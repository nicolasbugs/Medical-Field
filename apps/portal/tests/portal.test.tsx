import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Portal } from '../src/portal.tsx'

const token = 'session-token'
let root: Root
const container = document.createElement('div')
document.body.append(container)
const items = [{ id: 'encounter-1', occurredAt: '2026-12-05T12:00:00Z', personName: 'Pessoa Sintética', identificationStatus: 'pending' }]

afterEach(async () => {
  await act(async () => root?.unmount())
  sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  container.replaceChildren()
})

it('lists confirmed encounters and requests a PDF with the session authorization', async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => String(input).endsWith('/atendimentos')
    ? Response.json(items)
    : new Response(new Blob(['%PDF-synthetic'], { type: 'application/pdf' }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:download'), revokeObjectURL: vi.fn() }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  root = createRoot(container)
  await act(async () => root.render(<Portal apiUrl="http://localhost:8082" accessToken={token} sessionProfessionalId="d901f67e-771d-4c78-b197-8c5dd42ad940" />))
  await vi.waitFor(() => expect(container.textContent).toContain('Pessoa Sintética'))
  await act(async () => container.querySelector<HTMLButtonElement>('.records-panel .secondary-button')!.click())
  expect(fetchMock).toHaveBeenCalledWith('http://localhost:8082/atendimentos/encounter-1/ficha.pdf',
    expect.objectContaining({ headers: { Authorization: `Bearer ${token}` } }))
})

it('requires recipient confirmation and submits the selected encounter with authorization', async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => String(input).endsWith('/atendimentos')
    ? Response.json(items)
    : Response.json({ id: 'delivery-1', encounterId: 'encounter-1', status: 'accepted' }, { status: 202 }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root.render(<Portal apiUrl="http://localhost:8082" accessToken={token} sessionProfessionalId="d901f67e-771d-4c78-b197-8c5dd42ad940" />))
  await vi.waitFor(() => expect(container.textContent).toContain('Pessoa Sintética'))
  const recipient = container.querySelector<HTMLInputElement>('input[type="email"]')!
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setNativeValue.call(recipient, 'hospital@example.com')
    recipient.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const confirm = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  await act(async () => confirm.click())
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.primary-button')?.disabled).toBe(false))
  await act(async () => container.querySelector<HTMLFormElement>('.send-panel form')!.requestSubmit())
  await vi.waitFor(() => expect(container.textContent).toContain('E-mail aceito pelo servidor de testes.'))
  expect(fetchMock).toHaveBeenCalledWith('http://localhost:8082/atendimentos/encounter-1/envios',
    expect.objectContaining({ method: 'POST', headers: expect.objectContaining({
      Authorization: `Bearer ${token}`, 'Idempotency-Key': expect.stringMatching(/^[0-9a-f-]{36}$/),
    }) }))
  expect(JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))).toEqual({ recipient: 'hospital@example.com', confirmRecipient: true })
})

it('reuses the same idempotency key after a pending response and page reload', async () => {
  let sends = 0
  const recoveredItems = [
    { id: 'encounter-0', occurredAt: '2026-12-05T11:00:00Z', personName: 'Outra Pessoa', identificationStatus: 'identified' },
    items[0],
  ]
  const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input) === '/api/identity/auth/login') {
      return Response.json({ accessToken: token, expiresIn: 28_800, displayName: 'Operador Sintético', professionalId: 'd901f67e-771d-4c78-b197-8c5dd42ad940' })
    }
    if (String(input).endsWith('/atendimentos')) return Response.json(recoveredItems)
    sends += 1
    return Response.json({ id: 'delivery-1', encounterId: 'encounter-1', status: 'pending' },
      { status: 202 })
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root.render(<Portal apiUrl="http://localhost:8082" accessToken={token} sessionProfessionalId="d901f67e-771d-4c78-b197-8c5dd42ad940" />))
  await vi.waitFor(() => expect(container.textContent).toContain('Pessoa Sintética'))
  const select = container.querySelector<HTMLSelectElement>('#encounter-select')!
  const setSelectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  await act(async () => {
    setSelectValue.call(select, 'encounter-1')
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const recipient = container.querySelector<HTMLInputElement>('input[type="email"]')!
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setNativeValue.call(recipient, 'hospital@example.com')
    recipient.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.primary-button')?.disabled).toBe(false))
  await act(async () => container.querySelector<HTMLFormElement>('.send-panel form')!.requestSubmit())
  await vi.waitFor(() => expect(container.textContent).toContain('pendente'))
  expect(container.querySelector<HTMLSelectElement>('#encounter-select')?.disabled).toBe(true)
  expect(container.querySelector<HTMLInputElement>('input[type="email"]')?.disabled).toBe(true)
  await act(async () => root.unmount())
  container.replaceChildren()
  root = createRoot(container)
  await act(async () => root.render(<Portal apiUrl="http://localhost:8082" />))
  const loginForm = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')!
  await act(async () => {
    const kind = loginForm.querySelector<HTMLSelectElement>('select[name="kind"]')!
    setSelectValue.call(kind, 'crm')
    kind.dispatchEvent(new Event('change', { bubbles: true }))
    for (const [name, value] of [['issuer', 'Univates'], ['number', 'CRM-001'], ['password', 'synthetic-password']]) {
      const input = loginForm.querySelector<HTMLInputElement>(`input[name="${name}"]`)!
      setNativeValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    loginForm.requestSubmit()
  })
  await vi.waitFor(() => expect(container.textContent).toContain('Pessoa Sintética'))
  const reloadedRecipient = container.querySelector<HTMLInputElement>('input[type="email"]')!
  expect(reloadedRecipient.value).toBe('hospital@example.com')
  expect(reloadedRecipient.disabled).toBe(true)
  expect(container.querySelector<HTMLSelectElement>('#encounter-select')?.value).toBe('encounter-1')
  expect(container.querySelector<HTMLSelectElement>('#encounter-select')?.disabled).toBe(true)
  await act(async () => container.querySelector<HTMLFormElement>('.send-panel form')!.requestSubmit())
  await vi.waitFor(() => expect(container.textContent).toContain('pendente'))

  const sendCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/envios'))
  expect(sendCalls).toHaveLength(2)
  expect(sendCalls[0]?.[1]?.headers).toEqual(sendCalls[1]?.[1]?.headers)
  expect(sendCalls[0]?.[1]?.body).toBe(sendCalls[1]?.[1]?.body)
})
