import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Portal } from '../src/portal.tsx'

const container = document.createElement('div')
document.body.append(container)
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  container.replaceChildren()
  sessionStorage.clear()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('logs a professional in through identity before requesting portal records', async () => {
  const token = 'issued-portal-session'
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _options?: RequestInit) => String(input) === '/api/identity/auth/login'
    ? Response.json({ accessToken: token, expiresIn: 28_800, displayName: 'Operador Sintético', professionalId: 'd901f67e-771d-4c78-b197-8c5dd42ad940' })
    : Response.json([]))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root?.render(<Portal apiUrl="http://localhost:8082" />))

  const form = container.querySelector<HTMLFormElement>('form[aria-labelledby="login-heading"]')
  expect(form).not.toBeNull()
  const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  await act(async () => {
    const kind = form!.querySelector<HTMLSelectElement>('select[name="kind"]')!
    setSelect.call(kind, 'coren')
    kind.dispatchEvent(new Event('change', { bubbles: true }))
    for (const [name, value] of [['issuer', 'Univates'], ['number', 'COREN-001'], ['password', 'synthetic-password']]) {
      const input = form!.querySelector<HTMLInputElement>(`input[name="${name}"]`)!
      setInput.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    form!.requestSubmit()
  })

  await vi.waitFor(() => expect(container.textContent).toContain('Operador Sintético'))
  const identityCall = fetchMock.mock.calls.find(([url]) => String(url) === '/api/identity/auth/login')
  expect(JSON.parse(String(identityCall?.[1]?.body))).toEqual({
    kind: 'coren', issuer: 'Univates', number: 'COREN-001', password: 'synthetic-password',
  })
  expect(fetchMock).toHaveBeenLastCalledWith('http://localhost:8082/atendimentos',
    expect.objectContaining({ headers: { Authorization: `Bearer ${token}` } }))
  expect(localStorage.length).toBe(0)
  expect(sessionStorage.length).toBe(0)
})
