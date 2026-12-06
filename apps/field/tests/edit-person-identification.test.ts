import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'

import { editPersonIdentification } from '../src/features/people/edit-person-identification.ts'
import { registerProvisionalPerson } from '../src/features/people/register-provisional-person.ts'
import { openFieldDatabase, readPeople } from '../src/storage/field-database.ts'
import { syncPendingPeople } from '../src/sync/sync-pending-people.ts'
import { activateTestProfile, seedLegacyPerson } from './field-fixtures.ts'

const professionalId = 'professional-a'

function readQueue(database: IDBDatabase): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const request = database.transaction('outbox').objectStore('outbox').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

it('recupera duas edições offline e usa os recibos anteriores como base', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, professionalId)
  const person = await registerProvisionalPerson(database, {}, profile)
  await editPersonIdentification(database, person.id, { fullName: 'Nome Declarado' }, profile)
  expect((await readPeople(database))[0]).toMatchObject({ fullName: 'Nome Declarado', identificationStatus: 'pending' })
  await editPersonIdentification(database, person.id, {
    fullName: 'Pessoa Sintética', birthDate: '2000-02-29', documentKind: 'cpf', documentNumber: '123.456.789-00',
  }, profile)
  database.close()
  const reopened = await openFieldDatabase(databaseName)
  context.onTestFinished(() => reopened.close())
  expect((await readPeople(reopened))[0]).toMatchObject({
    id: person.id, fullName: 'Pessoa Sintética', identificationStatus: 'identified', birthDate: '2000-02-29',
    documentKind: 'cpf', documentNumber: '12345678900', syncStatus: 'pending',
  })
  const queue = await readQueue(reopened)
  expect(queue).toHaveLength(3)
  const create = queue.find((item) => item.action === 'create')!
  const partialEdit = queue.find((item) => item.previousOperationId === create.operationId)!
  const completeEdit = queue.find((item) => item.previousOperationId === partialEdit.operationId)!
  expect(partialEdit.baseVersion).toBeNull()
  expect(completeEdit.baseVersion).toBeNull()

  const unauthorized = vi.fn(async () => new Response(null, { status: 401 }))
  expect((await syncPendingPeople(reopened, '/sync/operations', 'expirado', profile, unauthorized)).status).toBe('session')
  expect(await readQueue(reopened)).toEqual(queue)

  const sent: Array<Record<string, unknown>> = []
  const respond = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    const operation = JSON.parse(String(options?.body))
    sent.push(operation)
    return Response.json({ operationId: operation.operationId, resourceId: person.id, status: 'confirmed', version: sent.length })
  })
  expect((await syncPendingPeople(reopened, '/sync/operations', 'teste', profile, respond)).status).toBe('completed')
  expect(sent.map((operation) => [operation.operationId, operation.action, operation.baseVersion])).toEqual([
    [create.operationId, 'create', null],
    [partialEdit.operationId, 'update-identification', 1],
    [completeEdit.operationId, 'update-identification', 2],
  ])
  expect(sent[1]).not.toHaveProperty('previousOperationId')
  expect(await readQueue(reopened)).toEqual([])
  expect((await readPeople(reopened))[0]).toMatchObject({ syncStatus: 'synced', confirmedVersion: 3 })
})

it('preserva a pessoa e a fila quando a edição é inválida ou a operação não pode ser gravada', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, professionalId)
  const person = await registerProvisionalPerson(database, { declaredName: 'Cadastro Original' }, profile)
  const queue = await readQueue(database)
  await expect(editPersonIdentification(database, person.id, { fullName: 'Nome', birthDate: '2025-02-29' }, profile))
    .rejects.toThrow('Data de nascimento inválida.')
  const operationId = queue[0].operationId as ReturnType<typeof globalThis.crypto.randomUUID>
  const uuidMock = vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(operationId)
  context.onTestFinished(() => uuidMock.mockRestore())
  await expect(editPersonIdentification(database, person.id, { fullName: 'Nome Alternativo' }, profile))
    .rejects.toMatchObject({ name: 'ConstraintError' })
  expect(await readPeople(database)).toEqual([person])
  expect(await readQueue(database)).toEqual(queue)
})

it('atualiza a versão 1 do IndexedDB e mantém pessoas e operações anteriores', async (context) => {
  const databaseName = randomUUID()
  const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('people', { keyPath: 'id' })
      request.result.createObjectStore('outbox', { keyPath: 'operationId' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  context.onTestFinished(() => legacy.close())
  const created = await seedLegacyPerson(legacy)
  const olderQueue = await readQueue(legacy)
  legacy.close()

  const upgraded = await openFieldDatabase(databaseName)
  context.onTestFinished(() => upgraded.close())
  expect(upgraded.version).toBe(4)
  expect(await readPeople(upgraded)).toEqual([created])
  expect(await readQueue(upgraded)).toEqual(olderQueue)
  const profile = await activateTestProfile(upgraded, professionalId)
  await expect(editPersonIdentification(upgraded, created.id, { fullName: 'Nome Local Sintético' }, profile))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(await readQueue(upgraded)).toEqual(olderQueue)
})

it('repete a edição após perder a resposta e mantém sua sucessora ao receber conflito', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, professionalId)
  const person = await registerProvisionalPerson(database, {}, profile)
  const endpoint = '/sync/operations'
  const sync = (transport: typeof fetch) => syncPendingPeople(database, endpoint, 'teste', profile, transport)
  await sync(async (_url, options) => {
    const command = JSON.parse(String(options?.body))
    return Response.json({ operationId: command.operationId, resourceId: person.id, status: 'confirmed', version: 1 })
  })
  await editPersonIdentification(database, person.id, { fullName: 'Primeira Edição' }, profile)
  await editPersonIdentification(database, person.id, { fullName: 'Edição Mais Recente' }, profile)
  const pending = await readQueue(database)
  let firstBody: BodyInit | null | undefined
  expect((await sync(async (_url, options) => {
    firstBody = options?.body
    throw new TypeError('resposta perdida')
  })).status).toBe('retry')
  expect(await readQueue(database)).toEqual(pending)

  const replay = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    const command = JSON.parse(String(options?.body))
    return command.baseVersion === 1
      ? Response.json({ operationId: command.operationId, resourceId: person.id, status: 'confirmed', version: 2 })
      : new Response(null, { status: 409 })
  })
  expect((await sync(replay)).status).toBe('conflict')
  expect(replay.mock.calls[0][1]?.body).toBe(firstBody)
  expect(replay).toHaveBeenCalledTimes(2)
  expect(await readQueue(database)).toEqual([
    expect.objectContaining({ baseVersion: 2, payload: expect.objectContaining({ fullName: 'Edição Mais Recente' }) }),
  ])
  expect((await readPeople(database))[0]).toMatchObject({ fullName: 'Edição Mais Recente', confirmedVersion: 2, syncStatus: 'pending' })
})
