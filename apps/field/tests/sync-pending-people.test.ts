import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'

import { activateTestProfile, seedOwnedPerson } from './field-fixtures.ts'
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
  const person = await seedOwnedPerson(database, { declaredName: 'Pessoa Sintética' }, 'professional-a')
  const profile = await activateTestProfile(database, 'professional-a')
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
  expect(await syncPendingPeople(database, '/sync/operations', 'sessao-sintetica', profile, fetchOperation))
    .toEqual({ status: 'retry', confirmed: [] })
  expect(await readQueue(database)).toEqual(queue)
  expect(await readPeople(database)).toEqual([person])
  database.close()

  const reopened = await openFieldDatabase(name)
  context.onTestFinished(() => reopened.close())
  expect(await syncPendingPeople(reopened, '/sync/operations', 'sessao-sintetica', profile, fetchOperation))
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
  const person = await seedOwnedPerson(database, {}, 'professional-a')
  const profile = await activateTestProfile(database, 'professional-a')
  const queue = await readQueue(database)
  const fetchOperation = vi.fn(async () => new Response(null, { status: 401 }))

  expect(await syncPendingPeople(database, '/sync/operations', 'sessao-sintetica', profile, fetchOperation))
    .toEqual({ status: 'session', confirmed: [] })
  expect(await readQueue(database)).toEqual(queue)
  expect(await readPeople(database)).toEqual([person])
})

it('preserva a pendência se o recibo não corresponder à operação', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const person = await seedOwnedPerson(database, {}, 'professional-a')
  const profile = await activateTestProfile(database, 'professional-a')
  const queue = await readQueue(database)
  const fetchOperation = vi.fn(async () => Response.json({
    operationId: randomUUID(), resourceId: person.id, status: 'confirmed', version: 1,
  }))

  expect(await syncPendingPeople(database, '/sync/operations', 'sessao-sintetica', profile, fetchOperation))
    .toEqual({ status: 'retry', confirmed: [] })
  expect(await readQueue(database)).toEqual(queue)
  expect(await readPeople(database)).toEqual([person])
})

it('sends only operations created by the authenticated professional', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const first = await seedOwnedPerson(database, { declaredName: 'Pessoa da Profissional A' }, 'professional-a')
  const second = await seedOwnedPerson(database, { declaredName: 'Pessoa da Profissional B' }, 'professional-b')
  const profile = await activateTestProfile(database, 'professional-b')
  const fetchOperation = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const operation = JSON.parse(String(init?.body))
    return Response.json({
      operationId: operation.operationId, resourceId: operation.resourceId, status: 'confirmed', version: 1,
    })
  })

  await syncPendingPeople(database, '/sync/operations', 'session-b', profile, fetchOperation)

  expect(fetchOperation).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(fetchOperation.mock.calls[0]?.[1]?.body)).resourceId).toBe(second.id)
  expect((await readPeople(database)).find((person) => person.id === first.id)?.syncStatus).toBe('pending')
  expect((await readPeople(database)).find((person) => person.id === second.id)?.syncStatus).toBe('synced')
})

it('stops a sync loop after the active session ends', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  await seedOwnedPerson(database, { declaredName: 'Primeira' }, 'professional-a')
  await seedOwnedPerson(database, { declaredName: 'Segunda' }, 'professional-a')
  const profile = await activateTestProfile(database, 'professional-a')
  const controller = new AbortController()
  const fetchOperation = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const operation = JSON.parse(String(init?.body))
    controller.abort()
    return Response.json({
      operationId: operation.operationId, resourceId: operation.resourceId, status: 'confirmed', version: 1,
    })
  })

  const result = await syncPendingPeople(database, '/sync/operations', 'session-a', profile, fetchOperation, controller.signal)

  expect(result.status).toBe('session')
  expect(fetchOperation).toHaveBeenCalledOnce()
  expect((await readPeople(database)).every((person) => person.syncStatus === 'pending')).toBe(true)
})

it('leaves a receipt pending when logout happens while the response body is being decoded', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const first = await seedOwnedPerson(database, {}, 'professional-a')
  const profile = await activateTestProfile(database, 'professional-a')
  const controller = new AbortController()
  const fetchOperation = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const operation = JSON.parse(String(init?.body))
    const response = new Response(null, { status: 200 })
    vi.spyOn(response, 'json').mockImplementation(async () => {
      controller.abort()
      return { operationId: operation.operationId, resourceId: operation.resourceId, status: 'confirmed', version: 1 }
    })
    return response
  })

  const result = await syncPendingPeople(database, '/sync/operations', 'session-a', profile, fetchOperation, controller.signal)

  expect(result).toEqual({ status: 'session', confirmed: [] })
  expect(await readPeople(database)).toEqual([first])
  expect(await readQueue(database)).toHaveLength(1)
})
