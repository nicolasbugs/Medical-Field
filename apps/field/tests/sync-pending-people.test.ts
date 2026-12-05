import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'

import { registerProvisionalPerson } from '../src/features/people/register-provisional-person.ts'
import { openFieldDatabase, readPeople } from '../src/storage/field-database.ts'
import { syncPendingPeople } from '../src/sync/sync-pending-people.ts'

function readQueue(database: IDBDatabase): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction('outbox').objectStore('outbox').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

it('reabre a fila e repete a mesma operação após perder a resposta', async (context) => {
  const name = randomUUID()
  const database = await openFieldDatabase(name)
  context.onTestFinished(() => database.close())
  const person = await registerProvisionalPerson(database, { declaredName: 'Pessoa Sintética' })
  let receipt: { operationId: string; resourceId: string; status: string; version: number } | undefined
  const fetchOperation = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    const command = JSON.parse(String(options?.body))
    if (!receipt) {
      receipt = { operationId: command.operationId, resourceId: person.id, status: 'confirmed', version: 1 }
      throw new TypeError('resposta perdida após a confirmação no servidor')
    }
    return Response.json(receipt)
  })

  const queue = await readQueue(database)
  expect(await syncPendingPeople(database, '/sync/operations', 'sessao-sintetica', fetchOperation))
    .toEqual({ status: 'retry', confirmed: [] })
  expect(await readQueue(database)).toEqual(queue)
  expect(await readPeople(database)).toEqual([person])
  database.close()

  const reopened = await openFieldDatabase(name)
  context.onTestFinished(() => reopened.close())
  expect(await syncPendingPeople(reopened, '/sync/operations', 'sessao-sintetica', fetchOperation))
    .toEqual({ status: 'completed', confirmed: [receipt] })
  expect(fetchOperation).toHaveBeenCalledTimes(2)
  const [firstCall, secondCall] = fetchOperation.mock.calls
  expect(firstCall).toEqual(secondCall)
  expect(firstCall[1]).toMatchObject({
    method: 'POST',
    headers: { Authorization: 'Bearer sessao-sintetica', 'Content-Type': 'application/json' },
  })
  expect(JSON.parse(String(firstCall[1]?.body))).not.toHaveProperty('status')
  expect(await readQueue(reopened)).toEqual([])
  expect(await readPeople(reopened)).toEqual([{ ...person, confirmedVersion: 1, syncStatus: 'synced' }])
})
it('mantém a mesma pendência para outra sessão quando a API responder 401', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const person = await registerProvisionalPerson(database)
  const queue = await readQueue(database)
  const fetchOperation = vi.fn(async () => new Response(null, { status: 401 }))

  expect(await syncPendingPeople(database, '/sync/operations', 'sessao-sintetica', fetchOperation))
    .toEqual({ status: 'session', confirmed: [] })
  expect(await readQueue(database)).toEqual(queue)
  expect(await readPeople(database)).toEqual([person])
})

it('preserva a pendência se o recibo não corresponder à operação', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const person = await registerProvisionalPerson(database)
  const queue = await readQueue(database)
  const fetchOperation = vi.fn(async () => Response.json({
    operationId: randomUUID(), resourceId: person.id, status: 'confirmed', version: 1,
  }))

  expect(await syncPendingPeople(database, '/sync/operations', 'sessao-sintetica', fetchOperation))
    .toEqual({ status: 'retry', confirmed: [] })
  expect(await readQueue(database)).toEqual(queue)
  expect(await readPeople(database)).toEqual([person])
})
