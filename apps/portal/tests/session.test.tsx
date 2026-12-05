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

it('keeps an edited bearer token out of requests until the operator applies the session', async () => {
  const fetchMock = vi.fn(async () => Response.json([]))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () => root.render(<Portal apiUrl="http://localhost:8082" />))
  const tokenInput = container.querySelector<HTMLInputElement>('#session-token')!
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setNativeValue.call(tokenInput, 'authorized-session-token')
    tokenInput.dispatchEvent(new Event('input', { bubbles: true }))
  })

  expect(fetchMock).not.toHaveBeenCalled()
  await act(async () => container.querySelector<HTMLButtonElement>('.session-submit')!.click())
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('http://localhost:8082/atendimentos',
    expect.objectContaining({ headers: { Authorization: 'Bearer authorized-session-token' } })))
})
