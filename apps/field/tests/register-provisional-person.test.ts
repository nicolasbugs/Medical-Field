import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import 'fake-indexeddb/auto'
import { test, vi } from 'vitest'

import { registerProvisionalPerson } from '../src/features/people/register-provisional-person.ts'
import { openFieldDatabase } from '../src/storage/field-database.ts'
import { activateTestProfile } from './field-fixtures.ts'

function readRecords(database: IDBDatabase, storeName: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction(storeName).objectStore(storeName).getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

test('preserva a pessoa provisória e a operação pendente ao reabrir o banco', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())

  const profile = await activateTestProfile(database)
  const person = await registerProvisionalPerson(database, { declaredName: '  Pessoa Teste  ' }, profile)
  database.close()
  const reopenedDatabase = await openFieldDatabase(databaseName)
  context.onTestFinished(() => reopenedDatabase.close())

  const people = await readRecords(reopenedDatabase, 'people')
  assert.deepEqual(people, [person])
  assert.equal(person.fullName, 'Pessoa Teste')
  assert.equal(person.identificationStatus, 'pending')
  assert.equal(person.confirmedVersion, null)
  assert.equal(person.syncStatus, 'pending')
  assert.equal(person.professionalId, profile.professionalId)
  const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
  assert.match(person.id, uuid)
  assert.equal(new Date(person.createdAt).toISOString(), person.createdAt)

  const operations = await readRecords(reopenedDatabase, 'outbox')
  assert.equal(operations.length, 1)
  const [operation] = operations as Array<{ operationId: string }>
  assert.match(operation.operationId, uuid)
  assert.notEqual(operation.operationId, person.id)
  assert.deepEqual(operation, {
    operationId: operation.operationId,
    resourceType: 'person',
    resourceId: person.id,
    action: 'create',
    payload: {
      id: person.id,
      identificationStatus: 'pending',
      fullName: 'Pessoa Teste',
    },
    baseVersion: null,
    professionalId: profile.professionalId,
    status: 'pending',
    createdAt: person.createdAt,
  })
})

test('desfaz a nova pessoa se a gravação da operação falhar', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())

  const profile = await activateTestProfile(database)
  const originalPerson = await registerProvisionalPerson(database, {}, profile)
  assert.equal(originalPerson.fullName, null)
  const originalOperations = await readRecords(database, 'outbox')
  const [originalOperation] = originalOperations as Array<{ operationId: string }>
  const nextPersonId = randomUUID()
  const identifiers = [nextPersonId, originalOperation.operationId]
  const randomUUIDMock = vi.spyOn(globalThis.crypto, 'randomUUID')
    .mockImplementation(() => identifiers.shift()!)
  context.onTestFinished(() => randomUUIDMock.mockRestore())

  await assert.rejects(registerProvisionalPerson(database, {}, profile), { name: 'ConstraintError' })

  assert.deepEqual(await readRecords(database, 'people'), [originalPerson])
  assert.deepEqual(await readRecords(database, 'outbox'), originalOperations)
})
