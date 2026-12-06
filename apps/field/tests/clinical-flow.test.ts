import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'

import { registerProvisionalPerson } from '../src/features/people/register-provisional-person.ts'
import { readClinicalEntries, readMedicationCatalog, replaceMedicationCatalog, saveClinicalEntry } from '../src/storage/clinical-database.ts'
import { openFieldDatabase, readAllPendingOperations, readPeople } from '../src/storage/field-database.ts'
import { syncPendingPeople } from '../src/sync/sync-pending-people.ts'
import { refreshMedicationCatalog } from '../src/sync/refresh-medication-catalog.ts'
import { committedWrite } from '../src/storage/indexed-db.ts'
import { removeFieldProfile } from '../src/storage/field-profile.ts'
import { activateTestProfile, seedLegacyClinicalEntry, seedLegacyPerson } from './field-fixtures.ts'

const observedAt = '2026-12-04T15:03:00.000Z'
const professionalId = 'professional-a'

it('preserves the complete legacy queue, including dependent clinical operations', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const person = await seedLegacyPerson(database)
  const [creation] = await readAllPendingOperations(database)
  const record = await seedLegacyClinicalEntry(database, 'medicalRecords', 'medical-record', { personId: person.id }, creation.operationId)
  await seedLegacyClinicalEntry(database, 'encounters', 'encounter',
    { medicalRecordId: record.resourceId, occurredAt: observedAt }, record.operationId)
  const before = await readAllPendingOperations(database)

  const profile = await activateTestProfile(database, professionalId)
  const transport = vi.fn(async () => new Response(null, { status: 409 }))
  await syncPendingPeople(database, '/sync/operations', 'synthetic', profile, transport)
  expect(transport).not.toHaveBeenCalled()
  expect(await readAllPendingOperations(database)).toEqual(before)
  expect(before).toHaveLength(3)
  expect(before.every((operation) => operation.professionalId == null)).toBe(true)
})

it('reabre a ficha criada offline e só envia cada filho após o recibo do pai', async (context) => {
  const name = randomUUID()
  const database = await openFieldDatabase(name)
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, professionalId)
  const person = await registerProvisionalPerson(database, {}, profile)
  const record = await saveClinicalEntry(database, 'medical-record', { personId: person.id }, profile)
  const encounter = await saveClinicalEntry(database, 'encounter', { medicalRecordId: record.id, occurredAt: observedAt, notes: 'Ocorrência sintética' }, profile)
  const assessment = await saveClinicalEntry(database, 'assessment', { encounterId: encounter.id, observedAt, heartRate: 78, glasgowEye: 4 }, profile)
  await saveClinicalEntry(database, 'triage-assessment', { encounterId: encounter.id, assessedAt: observedAt, protocolCode: 'START', classificationCode: 'Rótulo declarado' }, profile)
  const medication = { id: randomUUID(), code: 'SINTÉTICO', name: 'Item sintético' }
  await replaceMedicationCatalog(database, [medication], profile)
  await saveClinicalEntry(database, 'medication-administration', { encounterId: encounter.id, medicationId: medication.id, medicationLabel: medication.name,
    administeredAt: observedAt, quantity: 0.5, unit: 'unidade sintética', route: 'via declarada' }, profile)
  database.close()

  const reopened = await openFieldDatabase(name)
  context.onTestFinished(() => reopened.close())
  expect(await readClinicalEntries(reopened, 'assessment', encounter.id)).toEqual([{ ...assessment, professionalId }])
  expect(await readClinicalEntries(reopened, 'encounter', record.id)).toEqual([{ ...encounter, professionalId }])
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
  expect((await syncPendingPeople(reopened, '/sync/operations', 'synthetic', profile, failed)).status).toBe('retry')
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
  expect((await syncPendingPeople(reopened, '/sync/operations', 'synthetic', profile, resume)).status).toBe('completed')
  expect(sent.slice(0, 2)).toEqual(['medical-record', 'encounter'])
  expect(sent.slice(2).sort()).toEqual(['assessment', 'medication-administration', 'triage-assessment'])
  expect(await readClinicalEntries(reopened, 'assessment', encounter.id)).toEqual([{ ...assessment, professionalId, confirmedVersion: 1, syncStatus: 'synced' }])
})

it('reverte a ficha local se a mesma operação já existe na fila', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, professionalId)
  const person = await registerProvisionalPerson(database, {}, profile)
  const existingID = await new Promise<ReturnType<typeof globalThis.crypto.randomUUID>>((resolve, reject) => {
    const request = database.transaction('outbox').objectStore('outbox').getAllKeys()
    request.onsuccess = () => resolve(request.result[0] as ReturnType<typeof globalThis.crypto.randomUUID>)
    request.onerror = () => reject(request.error)
  })
  const ids = [randomUUID(), existingID]
  const mock = vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => ids.shift()!)
  context.onTestFinished(() => mock.mockRestore())
  await expect(saveClinicalEntry(database, 'medical-record', { personId: person.id }, profile)).rejects.toMatchObject({ name: 'ConstraintError' })
  expect(await readClinicalEntries(database, 'medical-record', person.id)).toEqual([])
})

it('atualiza o catálogo por GET autenticado e mantém a cópia local em falha', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, professionalId)
  const item = { id: randomUUID(), code: 'CAT-TESTE', name: 'Item sintético' }
  const send = vi.fn(async () => Response.json([{ ...item, active: true }]))
  expect(await refreshMedicationCatalog(database, '/medicamentos', 'synthetic', profile, send)).toBe('completed')
  expect(send).toHaveBeenCalledWith('/medicamentos', expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer synthetic' } }))
  expect(await readMedicationCatalog(database)).toEqual([item])
  expect(await refreshMedicationCatalog(database, '/medicamentos', 'synthetic', profile, async () => new Response(null, { status: 401 }))).toBe('session')
  expect(await refreshMedicationCatalog(database, '/medicamentos', 'synthetic', profile, async () => Response.json([{ id: 'incompleto' }]))).toBe('retry')
  expect(await readMedicationCatalog(database)).toEqual([item])
})

it('retém o catálogo anterior se a sessão termina na leitura da resposta', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, professionalId)
  const original = { id: randomUUID(), code: 'ANTIGO', name: 'Item anterior' }
  await replaceMedicationCatalog(database, [original], profile)
  const controller = new AbortController()
  const next = { id: randomUUID(), code: 'NOVO', name: 'Item posterior', active: true }
  const response = new Response(null, { status: 200 })
  vi.spyOn(response, 'json').mockImplementation(async () => {
    controller.abort()
    return [next]
  })

  expect(await refreshMedicationCatalog(database, '/medicamentos', 'synthetic', profile, async () => response, controller.signal)).toBe('session')
  expect(await readMedicationCatalog(database)).toEqual([original])
})

it('retém o catálogo se outra aba encerrar a ativação enquanto aguarda a resposta', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, professionalId)
  const original = { id: randomUUID(), code: 'ANTIGO', name: 'Catálogo anterior' }
  await replaceMedicationCatalog(database, [original], profile)
  const reply = Promise.withResolvers<Response>()
  const transport = vi.fn(async () => reply.promise)
  const refresh = refreshMedicationCatalog(database, '/medicamentos', 'synthetic', profile, transport)
  await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce())
  await removeFieldProfile(database, profile)
  reply.resolve(Response.json([{ id: randomUUID(), code: 'NOVO', name: 'Catálogo posterior', active: true }]))

  expect(await refresh).toBe('revoked')
  expect(await readMedicationCatalog(database)).toEqual([original])
  transport.mockClear()
  expect(await refreshMedicationCatalog(database, '/medicamentos', 'synthetic', profile, transport)).toBe('revoked')
  expect(transport).not.toHaveBeenCalled()
})

it('cancela uma escrita local pendente antes de confirmar a transação', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const controller = new AbortController()
  const operation = committedWrite(database, ['medications'], (transaction) => {
    transaction.objectStore('medications').add({ id: randomUUID(), code: 'SEM-SESSAO', name: 'Item cancelado' })
  }, controller.signal)
  controller.abort()

  await expect(operation).rejects.toMatchObject({ name: 'AbortError' })
  expect(await readMedicationCatalog(database)).toEqual([])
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
  const person = await seedLegacyPerson(previous)
  const queue = await readAllPendingOperations(previous)
  previous.close()
  const upgraded = await openFieldDatabase(name)
  context.onTestFinished(() => upgraded.close())
  const profile = await activateTestProfile(upgraded, professionalId)
  expect(upgraded.version).toBe(4)
  await expect(saveClinicalEntry(upgraded, 'medical-record', { personId: person.id }, profile))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(await readClinicalEntries(upgraded, 'medical-record', person.id)).toEqual([])
  expect(await readPeople(upgraded)).toEqual([person])
  expect(await readAllPendingOperations(upgraded)).toEqual(queue)
})

it('informa que a operação própria depende de registro pendente de outro profissional', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, 'professional-b')
  const person = await registerProvisionalPerson(database, {}, profile)
  const record = await saveClinicalEntry(database, 'medical-record', { personId: person.id }, profile)
  const queue = await readAllPendingOperations(database)
  await committedWrite(database, ['outbox'], (transaction) => {
    const dependent = queue.find((operation) => operation.resourceId === record.id)!
    transaction.objectStore('outbox').put({ ...dependent, professionalId: 'professional-a' })
  })
  const activeProfile = await activateTestProfile(database, 'professional-a')
  const transport = vi.fn(async () => new Response(null, { status: 409 }))
  const result = await syncPendingPeople(database, '/sync/operations', 'synthetic', activeProfile, transport)
  expect(result).toEqual({ status: 'blocked', confirmed: [] })
  expect(transport).not.toHaveBeenCalled()
  expect(await readAllPendingOperations(database)).toHaveLength(2)
})
