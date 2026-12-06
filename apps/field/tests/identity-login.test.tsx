// @vitest-environment jsdom

import { randomUUID } from 'node:crypto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { App } from '../src/app.tsx'
import { registerProvisionalPerson } from '../src/features/people/register-provisional-person.ts'
import { createClinicalStores } from '../src/storage/clinical-database.ts'
import { openFieldDatabase, readAllPendingOperations } from '../src/storage/field-database.ts'
import { readFieldProfile, readStoredFieldProfile, removeFieldProfile, revokeFieldProfile, writeFieldProfile } from '../src/storage/field-profile.ts'
import { committedWrite } from '../src/storage/indexed-db.ts'
import { activateTestProfile, seedLegacyClinicalEntry, seedLegacyPerson, seedOwnedPerson } from './field-fixtures.ts'

const container = document.createElement('div')
document.body.append(container)
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  container.replaceChildren()
  vi.restoreAllMocks()
  localStorage.clear()
  vi.unstubAllGlobals()
})

async function openApp(databaseName: string) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root?.render(<App databaseName={databaseName} />))
}

async function submitProfessionalLogin() {
  const form = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')!
  await vi.waitFor(() => expect(form.querySelector<HTMLButtonElement>('button')?.disabled).toBe(false))
  await act(async () => {
    for (const [field, value] of [['issuer', 'Univates'], ['number', 'SOC-001'], ['password', 'synthetic-password']]) {
      form.querySelector<HTMLInputElement>(`input[name="${field}"]`)!.value = value
    }
    form.requestSubmit()
  })
}

async function clickButton(label: string) {
  const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label)
  expect(button).toBeDefined()
  await act(async () => button!.click())
}

it('does not authenticate with a device ID that could not be persisted', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage unavailable') })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root?.render(<App databaseName={randomUUID()} />))
  await vi.waitFor(() => expect(container.querySelector<HTMLInputElement>('input[name="issuer"]')).not.toBeNull())

  expect(container.querySelector<HTMLButtonElement>('form[aria-labelledby="login-heading"] button')?.disabled).toBe(true)
  expect(container.textContent).toContain('armazenamento local')
})

it('preserves pending operations when another professional attempts to sync them', async () => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  await seedOwnedPerson(database, { declaredName: 'Pessoa Mantida no Tablet' }, 'original-professional')
  expect(await readAllPendingOperations(database)).toEqual(expect.arrayContaining([
    expect.objectContaining({ professionalId: 'original-professional' }),
  ]))
  database.close()
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input) === '/api/identity/auth/login'
    ? Response.json({ accessToken: 'different-session', expiresIn: 28_800, displayName: 'Outra Pessoa', professionalId: 'different-professional' })
    : Response.json({}))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root?.render(<App databaseName={databaseName} />))
  await vi.waitFor(() => expect(container.querySelector<HTMLInputElement>('input[name="declaredName"]')).not.toBeNull())
  const loginForm = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')!
  const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  await vi.waitFor(() => expect(loginForm.querySelector<HTMLButtonElement>('button')?.disabled).toBe(false))
  await act(async () => {
    const kind = loginForm.querySelector<HTMLSelectElement>('select[name="kind"]')!
    setSelect.call(kind, 'rescuer')
    kind.dispatchEvent(new Event('change', { bubbles: true }))
    for (const [field, value] of [['issuer', 'Univates'], ['number', 'SOC-002'], ['password', 'synthetic-password']]) {
      const input = loginForm.querySelector<HTMLInputElement>(`input[name="${field}"]`)!
      setInput.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    loginForm.requestSubmit()
  })

  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/identity/auth/login', expect.anything()))
  await vi.waitFor(() => expect(container.textContent).toContain('Sessão de Outra Pessoa ativa'))
  expect(container.textContent).not.toContain('Pessoa Mantida no Tablet')
  expect(fetchMock.mock.calls.some(([url]) => String(url) === '/sync/operations')).toBe(false)
  const reopened = await openFieldDatabase(databaseName)
  expect(await readAllPendingOperations(reopened)).toEqual([expect.objectContaining({ professionalId: 'original-professional' })])
  reopened.close()
})

it('logs in through identity and uses the issued session to sync pending field data', async () => {
  const token = 'issued-field-session'
  const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input) === '/api/identity/auth/login') {
      return Response.json({ accessToken: token, expiresIn: 28_800, displayName: 'Socorrista Sintético', professionalId: 'd901f67e-771d-4c78-b197-8c5dd42ad940' })
    }
    const operation = JSON.parse(String(options?.body))
    return Response.json({
      operationId: operation.operationId,
      resourceId: operation.resourceId,
      status: 'confirmed',
      version: 1,
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const databaseName = randomUUID()
  const saved = await openFieldDatabase(databaseName)
  await seedOwnedPerson(saved, { declaredName: 'Pessoa Sintética Offline' }, 'd901f67e-771d-4c78-b197-8c5dd42ad940')
  saved.close()
  root = createRoot(container)
  await act(async () => root?.render(<App databaseName={databaseName} />))
  await vi.waitFor(() => expect(container.querySelector<HTMLInputElement>('input[name="declaredName"]')).not.toBeNull())
  const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  expect(container.textContent).not.toContain('Pessoa Sintética Offline')

  const loginForm = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')
  expect(loginForm).not.toBeNull()
  await vi.waitFor(() => expect(loginForm!.querySelector<HTMLButtonElement>('button')?.disabled).toBe(false))
  const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  await act(async () => {
    setSelect.call(loginForm!.querySelector('select[name="kind"]'), 'rescuer')
    loginForm!.querySelector('select[name="kind"]')!.dispatchEvent(new Event('change', { bubbles: true }))
    for (const [field, value] of [['issuer', 'Univates'], ['number', 'SOC-001'], ['password', 'synthetic-password']]) {
      const input = loginForm!.querySelector<HTMLInputElement>(`input[name="${field}"]`)!
      setInput.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    loginForm!.requestSubmit()
  })

  await vi.waitFor(() => expect(container.querySelector('li')?.textContent).toContain('Sincronizado'))
  expect(fetchMock).toHaveBeenCalledWith('/api/identity/auth/login', expect.objectContaining({ method: 'POST' }))
  const loginRequest = fetchMock.mock.calls.find(([url]) => String(url) === '/api/identity/auth/login')
  const loginBody = JSON.parse(String(loginRequest?.[1]?.body))
  expect(loginBody).toMatchObject({ kind: 'rescuer', issuer: 'Univates', number: 'SOC-001', deviceId: expect.stringMatching(/^[0-9a-f-]{36}$/) })
  const syncRequest = fetchMock.mock.calls.find(([url]) => String(url) === '/sync/operations')
  expect(syncRequest?.[1]?.headers).toMatchObject({ Authorization: `Bearer ${token}` })
  expect(localStorage.getItem('medical-field-device-id')).toBe(loginBody.deviceId)
  expect(localStorage.getItem('medical-field-device-id')).not.toContain(token)
})

it('leaves legacy operations without an author blocked and never offers to reassign them', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  const professionalId = randomUUID()
  const otherProfessional = randomUUID()
  const legacyPerson = await seedLegacyPerson(database)
  const [legacyOperation] = await readAllPendingOperations(database)
  await seedOwnedPerson(database, { declaredName: 'Outro cadastro' }, otherProfessional)
  const record = await seedLegacyClinicalEntry(database, 'medicalRecords', 'medical-record', { personId: legacyPerson.id }, legacyOperation.operationId)
  await seedLegacyClinicalEntry(database, 'encounters', 'encounter',
    { medicalRecordId: record.resourceId, occurredAt: '2026-12-05T12:00:00Z' }, record.operationId)
  const before = await readAllPendingOperations(database)
  const sent: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input) === '/api/identity/auth/login') {
      return Response.json({ accessToken: 'legacy-session', displayName: 'Socorrista Sintético', professionalId })
    }
    const operation = JSON.parse(String(options?.body))
    sent.push(operation.resourceType)
    return Response.json({ operationId: operation.operationId, resourceId: operation.resourceId, status: 'confirmed', version: 1 })
  }))

  await openApp(databaseName)
  await submitProfessionalLogin()
  await vi.waitFor(() => expect(container.textContent).toContain('3 operações sem autoria bloqueadas'))
  expect(container.textContent).toContain('Sessão de Socorrista Sintético ativa')
  expect(container.textContent).not.toContain('Confirmar e sincronizar')
  await vi.waitFor(() => expect(container.textContent).toContain('Nenhum cadastro pendente deste perfil.'))
  expect(sent).toEqual([])
  expect(await readAllPendingOperations(database)).toEqual(before)
})

it('shows a synced person from IndexedDB v3 in read-only mode after upgrade', async (context) => {
  const databaseName = randomUUID()
  const previous = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 3)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('people', { keyPath: 'id' })
      request.result.createObjectStore('outbox', { keyPath: 'operationId' }).createIndex('resourceId', 'resourceId')
      createClinicalStores(request.result)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const person = await seedLegacyPerson(previous, 'Pessoa confirmada no legado')
  const [pending] = await readAllPendingOperations(previous)
  await committedWrite(previous, ['people', 'outbox'], (transaction) => {
    transaction.objectStore('people').put({ ...person, confirmedVersion: 1, syncStatus: 'synced' })
    transaction.objectStore('outbox').delete(pending.operationId)
  })
  const medicalRecordId = randomUUID()
  const encounterId = randomUUID()
  const createdAt = '2026-12-05T12:00:00.000Z'
  const confirmed = { syncStatus: 'synced', confirmedVersion: 1, createdAt }
  await committedWrite(previous, ['medicalRecords', 'encounters', 'assessments'], (transaction) => {
    transaction.objectStore('medicalRecords').add({ ...confirmed, id: medicalRecordId, personId: person.id })
    transaction.objectStore('encounters').add({ ...confirmed, id: encounterId, medicalRecordId, occurredAt: createdAt, notes: 'Atendimento antigo confirmado' })
    transaction.objectStore('assessments').add({ ...confirmed, id: randomUUID(), encounterId, observedAt: createdAt, heartRate: 76 })
    transaction.objectStore('assessments').add({ ...confirmed, id: randomUUID(), encounterId, observedAt: createdAt,
      heartRate: 79, confirmedVersion: null, syncStatus: 'pending' })
  })
  expect(await readAllPendingOperations(previous)).toEqual([])
  previous.close()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  await activateTestProfile(database)

  await openApp(databaseName)
  await vi.waitFor(() => expect(container.textContent).toContain('Pessoa confirmada no legado'))
  const row = container.querySelector('li')!
  expect(row.textContent).toContain('Somente leitura')
  expect(row.querySelector('button')?.textContent).toBe('Consultar prontuário')
  await clickButton('Consultar prontuário')
  await vi.waitFor(() => expect(container.textContent).toContain('Atendimento antigo confirmado'))
  const history = container.querySelector('[aria-labelledby="record-heading"]')!
  expect(history.textContent).toContain('Somente leitura')
  expect(history.querySelector('form')).toBeNull()
  await vi.waitFor(() => expect(history.textContent).toContain('76'))
  expect(history.textContent).not.toContain('79')
  expect(await readAllPendingOperations(database)).toEqual([])
})

it('preserves a legacy identification draft without displaying it as a confirmed record', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  const person = await seedLegacyPerson(database, 'Novo nome ainda pendente')
  const [operation] = await readAllPendingOperations(database)
  await committedWrite(database, ['people', 'outbox'], (transaction) => {
    transaction.objectStore('people').put({ ...person, confirmedVersion: 2, syncStatus: 'pending', documentNumber: 'SINTETICO1' })
    transaction.objectStore('outbox').put({ ...operation, action: 'update-identification', baseVersion: 2 })
  })
  const queue = await readAllPendingOperations(database)
  await activateTestProfile(database)
  await openApp(databaseName)
  await vi.waitFor(() => expect(container.textContent).toContain('1 operação sem autoria bloqueada'))
  expect(container.textContent).not.toContain('Novo nome ainda pendente')
  expect(container.textContent).not.toContain('SINTETICO1')
  expect(await readAllPendingOperations(database)).toEqual(queue)
})

it('rejects a clinical write from another tab after logout and hides its data on focus', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  const activeProfile = await activateTestProfile(database, randomUUID(), 'Perfil ativo')
  await registerProvisionalPerson(database, { declaredName: 'Contato privado' }, activeProfile)
  const before = await readAllPendingOperations(database)
  await openApp(databaseName)
  await vi.waitFor(() => expect(container.textContent).toContain('Contato privado'))

  await removeFieldProfile(database, activeProfile)
  const field = container.querySelector<HTMLInputElement>('input[name="declaredName"]')!
  await act(async () => {
    field.value = 'Gravação de aba revogada'
    field.form!.requestSubmit()
  })
  await vi.waitFor(async () => {
    expect(container.textContent).toContain('Não foi possível salvar o cadastro.')
    expect((await readAllPendingOperations(database)).map((operation) => operation.operationId)).toEqual(before.map((operation) => operation.operationId))
    expect(container.textContent).not.toContain('Salvo no dispositivo. Aguardando sincronização.')
  })
  await act(async () => window.dispatchEvent(new Event('focus')))
  await vi.waitFor(() => expect(field.disabled).toBe(true))
  expect(container.textContent).not.toContain('Contato privado')
  expect(await readAllPendingOperations(database)).toEqual(before)
})

it('keeps logout locked and offers another attempt if writing the profile fails', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  await activateTestProfile(database, randomUUID(), 'Perfil ativo')
  await openApp(databaseName)
  await vi.waitFor(() => expect(container.textContent).toContain('Perfil de Perfil ativo'))
  const remove = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('simulated write failure') })
  await clickButton('Encerrar sessão')
  await vi.waitFor(() => expect(container.textContent).toContain('Tentar encerrar novamente'))
  expect(container.querySelector<HTMLInputElement>('input[name="declaredName"]')?.disabled).toBe(true)
  expect(await readStoredFieldProfile(database)).toMatchObject({ logoutPending: true })
  remove.mockRestore()
  await act(async () => root?.unmount())
  root = undefined
  await openApp(databaseName)
  await vi.waitFor(() => expect(container.textContent).not.toContain('Carregando cadastros…'))
  expect(container.querySelector<HTMLInputElement>('input[name="declaredName"]')?.disabled).toBe(true)
  expect(container.textContent).toContain('Tentar encerrar novamente')
  await clickButton('Tentar encerrar novamente')
  await vi.waitFor(async () => expect(await readStoredFieldProfile(database)).toBeUndefined())
  await vi.waitFor(() => expect(container.textContent).toContain('Sessão encerrada.'))
})

it('keeps logout locked after reloading when IndexedDB cannot mark the activation revoked', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  const profile = await activateTestProfile(database, randomUUID(), 'Perfil ativo')
  await registerProvisionalPerson(database, { declaredName: 'Cadastro protegido' }, profile)
  await openApp(databaseName)
  await vi.waitFor(() => expect(container.textContent).toContain('Cadastro protegido'))
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => { throw new Error('simulated mark failure') })
  await clickButton('Encerrar sessão')
  await vi.waitFor(() => expect(container.textContent).toContain('Tentar encerrar novamente'))
  put.mockRestore()
  expect(await readStoredFieldProfile(database)).toEqual(profile)

  await act(async () => root?.unmount())
  root = undefined
  await openApp(databaseName)
  await vi.waitFor(() => expect(container.textContent).not.toContain('Carregando cadastros…'))
  expect(container.querySelector<HTMLInputElement>('input[name="declaredName"]')?.disabled).toBe(true)
  expect(container.textContent).not.toContain('Cadastro protegido')
  expect(container.textContent).toContain('Tentar encerrar novamente')
  await clickButton('Tentar encerrar novamente')
  await vi.waitFor(async () => expect(await readStoredFieldProfile(database)).toBeUndefined())
})

it('preserves the logout marker for an older activation when a stale tab logs out', async (context) => {
  const database = await openFieldDatabase(randomUUID())
  context.onTestFinished(() => database.close())
  const first = await activateTestProfile(database, randomUUID(), 'Primeiro perfil')
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => { throw new Error('simulated mark failure') })
  await expect(revokeFieldProfile(database, first)).rejects.toThrow()
  put.mockRestore()
  expect(await readFieldProfile(database)).toBeUndefined()

  const second = { ...first, activationId: randomUUID(), displayName: 'Segundo perfil' }
  await revokeFieldProfile(database, second)
  await removeFieldProfile(database, second)

  expect(await readFieldProfile(database)).toBeUndefined()
})

it('aborts the authenticated request on logout and allows login again before the old response arrives', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  const professionalId = randomUUID()
  await seedOwnedPerson(database, {}, professionalId)
  const reply = Promise.withResolvers<Response>()
  let requestSignal: AbortSignal | null | undefined
  let requestStarted = false
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input) === '/api/identity/auth/login') {
      return Response.json({ accessToken: 'session-to-abort', displayName: 'Socorrista Sintético', professionalId })
    }
    requestSignal = options?.signal
    requestStarted = true
    return reply.promise
  }))

  await openApp(databaseName)
  await submitProfessionalLogin()
  await vi.waitFor(() => expect(container.textContent).toContain('Sincronizando…'))
  await vi.waitFor(() => expect(requestStarted).toBe(true))
  await clickButton('Encerrar sessão')
  expect(requestSignal?.aborted).toBe(true)
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('form[aria-labelledby="login-heading"] button')?.disabled).toBe(false))
  await act(async () => reply.resolve(new Response(null, { status: 401 })))
  expect(await readAllPendingOperations(database)).toHaveLength(1)
  expect(container.textContent).toContain('Sessão encerrada.')
})

it('preserves both operations when the active profile is revoked during synchronization in another tab', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  const professionalId = randomUUID()
  await seedOwnedPerson(database, { declaredName: 'Primeira pendência' }, professionalId)
  await seedOwnedPerson(database, { declaredName: 'Segunda pendência' }, professionalId)
  const before = await readAllPendingOperations(database)
  const reply = Promise.withResolvers<Response>()
  const requests: Array<{ operationId: string; resourceId: string }> = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input) === '/api/identity/auth/login') {
      return Response.json({ accessToken: 'profile-to-suspend', displayName: 'Socorrista Sintético', professionalId })
    }
    const operation = JSON.parse(String(options?.body))
    requests.push(operation)
    if (requests.length === 1) return reply.promise
    return Response.json({ ...operation, status: 'confirmed', version: 1 })
  }))

  await openApp(databaseName)
  await submitProfessionalLogin()
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  await removeFieldProfile(database, (await readFieldProfile(database))!)
  const { operationId, resourceId } = requests[0]
  await act(async () => reply.resolve(Response.json({ operationId, resourceId, status: 'confirmed', version: 1 })))
  await vi.waitFor(() => expect(container.textContent).not.toContain('Sincronizando…'))

  expect(requests).toHaveLength(1)
  expect(await readAllPendingOperations(database)).toEqual(before)
})

it('restores only the active offline profile and blocks clinical work after logout and reload', async (context) => {
  const databaseName = randomUUID()
  const database = await openFieldDatabase(databaseName)
  context.onTestFinished(() => database.close())
  const professionalId = randomUUID()
  const otherProfessional = randomUUID()
  await seedOwnedPerson(database, { declaredName: 'Pessoa de outro perfil' }, otherProfessional)
  const identity = vi.fn(async () => Response.json({ accessToken: 'offline-profile-token', displayName: 'Socorrista local', professionalId }))
  vi.stubGlobal('fetch', identity)
  await openApp(databaseName)
  const personField = () => container.querySelector<HTMLInputElement>('input[name="declaredName"]')!
  await vi.waitFor(() => expect(personField().disabled).toBe(true))
  expect(container.textContent).not.toContain('Pessoa de outro perfil')
  await submitProfessionalLogin()
  await vi.waitFor(() => expect(personField().disabled).toBe(false))
  await act(async () => root?.unmount())
  root = undefined

  const offline = vi.fn(async () => { throw new TypeError('offline') })
  vi.stubGlobal('fetch', offline)
  await openApp(databaseName)
  await vi.waitFor(() => expect(personField().disabled).toBe(false))
  await act(async () => {
    personField().value = 'Pessoa do perfil offline'
    personField().form!.requestSubmit()
  })
  await vi.waitFor(() => expect(container.textContent).toContain('Pessoa do perfil offline'))
  expect(container.textContent).not.toContain('Pessoa de outro perfil')
  expect(offline).not.toHaveBeenCalled()
  const beforeLogout = await readAllPendingOperations(database)
  expect(beforeLogout.map((operation) => operation.professionalId).sort()).toEqual([professionalId, otherProfessional].sort())

  await clickButton('Encerrar sessão')
  await vi.waitFor(() => expect(personField().disabled).toBe(true))
  expect(container.textContent).not.toContain('Pessoa do perfil offline')
  await act(async () => root?.unmount())
  root = undefined
  await openApp(databaseName)
  await vi.waitFor(() => expect(personField().disabled).toBe(true))
  expect(container.textContent).not.toContain('Pessoa do perfil offline')
  expect(container.textContent).not.toContain('Pessoa de outro perfil')
  expect(await readAllPendingOperations(database)).toEqual(beforeLogout)
})
