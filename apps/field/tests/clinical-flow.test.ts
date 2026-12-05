import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'

import { registerProvisionalPerson } from '../src/features/people/register-provisional-person.ts'
import { readClinicalEntries, readMedicationCatalog, replaceMedicationCatalog, saveClinicalEntry } from '../src/storage/clinical-database.ts'
import { openFieldDatabase } from '../src/storage/field-database.ts'
import { syncPendingPeople } from '../src/sync/sync-pending-people.ts'
import { refreshMedicationCatalog } from '../src/sync/refresh-medication-catalog.ts'

const observedAt = '2026-12-04T15:03:00.000Z'

it('reabre a ficha criada offline e só envia cada filho após o recibo do pai', async (context) => {
  const name = randomUUID()
  const database = await openFieldDatabase(name)
  context.onTestFinished(() => database.close())
  const person = await registerProvisionalPerson(database)
  const record = await saveClinicalEntry(database, 'medical-record', { personId: person.id })
  const encounter = await saveClinicalEntry(database, 'encounter', { medicalRecordId: record.id, occurredAt: observedAt, notes: 'Ocorrência sintética' })
  const assessment = await saveClinicalEntry(database, 'assessment', { encounterId: encounter.id, observedAt, heartRate: 78, glasgowEye: 4 })
  await saveClinicalEntry(database, 'triage-assessment', { encounterId: encounter.id, assessedAt: observedAt, protocolCode: 'START', classificationCode: 'Rótulo declarado' })
  const medication = { id: randomUUID(), code: 'SINTÉTICO', name: 'Item sintético' }
  await replaceMedicationCatalog(database, [medication])
  await saveClinicalEntry(database, 'medication-administration', { encounterId: encounter.id, medicationId: medication.id, medicationLabel: medication.name,
    administeredAt: observedAt, quantity: 0.5, unit: 'unidade sintética', route: 'via declarada' })
  database.close()

  const reopened = await openFieldDatabase(name)
  context.onTestFinished(() => reopened.close())
  expect(await readClinicalEntries(reopened, 'assessment', encounter.id)).toEqual([assessment])
  expect(await readClinicalEntries(reopened, 'encounter', record.id)).toEqual([encounter])
  expect(await readMedicationCatalog(reopened)).toEqual([medication])
  const confirmed = new Set<string>()
  let lostRecordBody: string | undefined
  const failed = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    const command = JSON.parse(String(options?.body))
    if (command.resourceType === 'medical-record') {
      expect(confirmed.has(person.id)).toBe(true)
      lostRecordBody = String(options?.body)
      throw new TypeError('resposta perdida após o prontuário')
    }
    confirmed.add(command.resourceId)
    return Response.json({ operationId: command.operationId, resourceId: command.resourceId, status: 'confirmed', version: 1 })
  })
  expect((await syncPendingPeople(reopened, '/sync/operations', 'synthetic', failed)).status).toBe('retry')
  expect(failed).toHaveBeenCalledTimes(2)
  const sent: string[] = []
  const resume = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    const body = String(options?.body)
    const command = JSON.parse(body)
    const parent = command.payload.personId ?? command.payload.medicalRecordId ?? command.payload.encounterId
    expect(confirmed.has(parent)).toBe(true)
    if (command.resourceType === 'medical-record') expect(body).toBe(lostRecordBody)
    expect(command).not.toHaveProperty('prerequisiteOperationId')
    confirmed.add(command.resourceId)
    sent.push(command.resourceType)
    return Response.json({ operationId: command.operationId, resourceId: command.resourceId, status: 'confirmed', version: 1 })
  })
  expect((await syncPendingPeople(reopened, '/sync/operations', 'synthetic', resume)).status).toBe('completed')
  expect(sent.slice(0, 2)).toEqual(['medical-record', 'encounter'])
  expect(sent.slice(2).sort()).toEqual(['assessment', 'medication-administration', 'triage-assessment'])
  expect(await readClinicalEntries(reopened, 'assessment', encounter.id)).toEqual([{ ...assessment, confirmedVersion: 1, syncStatus: 'synced' }])
})

it('reverte a ficha local se a mesma operação já existe na fila', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const person = await registerProvisionalPerson(database)
  const existingID = await new Promise<ReturnType<typeof globalThis.crypto.randomUUID>>((resolve, reject) => {
    const request = database.transaction('outbox').objectStore('outbox').getAllKeys()
    request.onsuccess = () => resolve(request.result[0] as ReturnType<typeof globalThis.crypto.randomUUID>)
    request.onerror = () => reject(request.error)
  })
  const ids = [randomUUID(), existingID]
  const mock = vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => ids.shift()!)
  context.onTestFinished(() => mock.mockRestore())
  await expect(saveClinicalEntry(database, 'medical-record', { personId: person.id })).rejects.toMatchObject({ name: 'ConstraintError' })
  expect(await readClinicalEntries(database, 'medical-record', person.id)).toEqual([])
})

it('atualiza o catálogo por GET autenticado e mantém a cópia local em falha', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const item = { id: randomUUID(), code: 'CAT-TESTE', name: 'Item sintético' }
  const send = vi.fn(async () => Response.json([{ ...item, active: true }]))
  expect(await refreshMedicationCatalog(database, '/medicamentos', 'synthetic', send)).toBe('completed')
  expect(send).toHaveBeenCalledWith('/medicamentos', expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer synthetic' } }))
  expect(await readMedicationCatalog(database)).toEqual([item])
  expect(await refreshMedicationCatalog(database, '/medicamentos', 'synthetic', async () => new Response(null, { status: 401 }))).toBe('session')
  expect(await refreshMedicationCatalog(database, '/medicamentos', 'synthetic', async () => Response.json([{ id: 'incompleto' }]))).toBe('retry')
  expect(await readMedicationCatalog(database)).toEqual([item])
})

it('atualiza o IndexedDB da versão 2 preservando pessoa e dependência pendente', async (context) => {
  const name = randomUUID()
  const previous = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 2)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('people', { keyPath: 'id' })
      request.result.createObjectStore('outbox', { keyPath: 'operationId' }).createIndex('resourceId', 'resourceId')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  context.onTestFinished(() => previous.close())
  const person = await registerProvisionalPerson(previous)
  previous.close()
  const upgraded = await openFieldDatabase(name)
  context.onTestFinished(() => upgraded.close())
  const record = await saveClinicalEntry(upgraded, 'medical-record', { personId: person.id })
  expect(upgraded.version).toBe(3)
  expect(await readClinicalEntries(upgraded, 'medical-record', person.id)).toEqual([record])
  const rejecting = vi.fn(async () => new Response(null, { status: 409 }))
  expect((await syncPendingPeople(upgraded, '/sync/operations', 'synthetic', rejecting)).status).toBe('conflict')
  expect(rejecting).toHaveBeenCalledOnce()
  expect(JSON.parse(String(rejecting.mock.calls[0][1]?.body)).resourceId).toBe(person.id)
  expect((await readClinicalEntries(upgraded, 'medical-record', person.id))[0].syncStatus).toBe('pending')
})
