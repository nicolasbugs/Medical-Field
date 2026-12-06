import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Portal } from '../src/portal.tsx'

let root: Root
const container = document.createElement('div')
document.body.append(container)

afterEach(async () => {
  await act(async () => root?.unmount())
  vi.unstubAllGlobals()
  container.replaceChildren()
})

it('does not request portal records before identity accepts the professional session', async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input) === '/api/identity/auth/login'
    ? Response.json({ accessToken: 'authorized-session-token', expiresIn: 28_800, displayName: 'Operador Sintético', professionalId: 'd901f67e-771d-4c78-b197-8c5dd42ad940' })
    : Response.json([]))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root.render(<Portal apiUrl="http://localhost:8082" />))
  const loginForm = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')!
  const fields = { kind: 'crm', issuer: 'Univates', number: '123', password: 'synthetic-password' }
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  const setSelectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  await act(async () => {
    const kind = loginForm.querySelector<HTMLSelectElement>('select[name="kind"]')!
    setSelectValue.call(kind, fields.kind)
    kind.dispatchEvent(new Event('change', { bubbles: true }))
    for (const [name, value] of Object.entries(fields).slice(1)) {
      const input = loginForm.querySelector<HTMLInputElement>(`input[name="${name}"]`)!
      setNativeValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })

  expect(fetchMock).not.toHaveBeenCalled()
  await act(async () => loginForm.requestSubmit())
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('http://localhost:8082/atendimentos',
    expect.objectContaining({ headers: { Authorization: 'Bearer authorized-session-token' } })))
})

it('re-enables login when the professional ends a session during a pending lookup', async () => {
  let releaseLookup: ((response: Response) => void) | undefined
  let lookupSignal: AbortSignal | null | undefined
  const fetchMock = vi.fn((input: RequestInfo | URL, options?: RequestInit) => String(input) === '/api/identity/auth/login'
    ? Promise.resolve(Response.json({ accessToken: 'session-token', expiresIn: 28_800, displayName: 'Profissional', professionalId: 'd901f67e-771d-4c78-b197-8c5dd42ad940' }))
    : new Promise<Response>((resolve) => { releaseLookup = resolve; lookupSignal = options?.signal }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root.render(<Portal apiUrl="http://localhost:8082" />))
  const loginForm = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')!
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  const setSelectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  await act(async () => {
    const kind = loginForm.querySelector<HTMLSelectElement>('select[name="kind"]')!
    setSelectValue.call(kind, 'crm')
    kind.dispatchEvent(new Event('change', { bubbles: true }))
    for (const [name, value] of Object.entries({ issuer: 'Univates', number: '123', password: 'synthetic-password' })) {
      const input = loginForm.querySelector<HTMLInputElement>(`input[name="${name}"]`)!
      setNativeValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  await act(async () => loginForm.requestSubmit())
  await vi.waitFor(() => expect(releaseLookup).toBeDefined())

  await act(async () => {
    Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Encerrar sessão')?.click()
  })
  const visibleLogin = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')!

  expect(lookupSignal?.aborted).toBe(true)
  expect(visibleLogin.querySelector<HTMLInputElement>('input[name="issuer"]')?.disabled).toBe(false)
  await act(async () => releaseLookup?.(Response.json([])))
})

it('discards a PDF response that arrives after the professional logs out', async () => {
  let releasePdf: ((response: Response) => void) | undefined
  let pdfSignal: AbortSignal | null | undefined
  const fetchMock = vi.fn((input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input) === '/api/identity/auth/login') {
      return Promise.resolve(Response.json({
        accessToken: 'session-token', expiresIn: 28_800, displayName: 'Profissional',
        professionalId: 'd901f67e-771d-4c78-b197-8c5dd42ad940',
      }))
    }
    if (String(input).endsWith('/atendimentos')) return Promise.resolve(Response.json([{
      id: 'encounter-1', occurredAt: '2026-12-05T12:00:00Z', personName: 'Pessoa Sintética', identificationStatus: 'pending',
    }]))
    return new Promise<Response>((resolve) => { releasePdf = resolve; pdfSignal = options?.signal })
  })
  const createObjectURL = vi.fn(() => 'blob:late-pdf')
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root.render(<Portal apiUrl="http://localhost:8082" />))
  const loginForm = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')!
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  const setSelectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  await act(async () => {
    const kind = loginForm.querySelector<HTMLSelectElement>('select[name="kind"]')!
    setSelectValue.call(kind, 'crm')
    kind.dispatchEvent(new Event('change', { bubbles: true }))
    for (const [name, value] of Object.entries({ issuer: 'Univates', number: '123', password: 'synthetic-password' })) {
      const input = loginForm.querySelector<HTMLInputElement>(`input[name="${name}"]`)!
      setNativeValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    loginForm.requestSubmit()
  })
  await vi.waitFor(() => expect(container.textContent).toContain('Pessoa Sintética'))
  await act(async () => container.querySelector<HTMLButtonElement>('.records-panel .secondary-button')?.click())
  await vi.waitFor(() => expect(releasePdf).toBeDefined())
  await act(async () => {
    Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Encerrar sessão')?.click()
  })
  await act(async () => releasePdf?.(new Response(new Blob(['%PDF-synthetic'], { type: 'application/pdf' }))))

  expect(pdfSignal?.aborted).toBe(true)
  expect(createObjectURL).not.toHaveBeenCalled()
  expect(container.querySelector('form[aria-labelledby="login-heading"]')).not.toBeNull()
})
