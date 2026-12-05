// @vitest-environment jsdom

import { randomUUID } from 'node:crypto'
import { deserialize, serialize } from 'node:v8'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'

import { App } from '../src/app.tsx'

let container: HTMLDivElement
let root: Root | undefined

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('structuredClone', (value: unknown) => deserialize(serialize(value)))
  container = document.createElement('div')
  document.body.append(container)
})

afterEach(async () => {
  await closeApp()
  container.remove()
  vi.unstubAllGlobals()
})

async function closeApp() {
  if (!root) return
  await act(async () => root?.unmount())
  root = undefined
}

async function openApp(databaseName: string, prepareOffline?: () => Promise<void>, catalogEndpoint?: string) {
  root = createRoot(container)
  await act(async () => root?.render(<App databaseName={databaseName} prepareOffline={prepareOffline} catalogEndpoint={catalogEndpoint} />))
}

async function expectEventually(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {})
    assertion()
  }, { timeout: 1000, interval: 10 })
}

async function submit(name?: string) {
  const form = container.querySelector('form')!
  await expectEventually(() => expect(form.querySelector('button')?.disabled).toBe(false))
  if (name !== undefined) form.querySelector('input')!.value = name
  await act(async () => form.requestSubmit())
}

it('salva pela tela e recupera o cadastro ao reabrir a aplicação', async () => {
  const databaseName = randomUUID()
  await openApp(databaseName)
  expect(container.querySelector('label')?.textContent).toBe('Nome declarado (opcional)')

  await submit('Pessoa Teste')
  await expectEventually(() => {
    expect(container.querySelector('[role="status"]')?.textContent)
      .toContain('Salvo no dispositivo. Aguardando sincronização.')
    expect(container.querySelector('li')?.textContent).toContain('Pessoa Teste')
  })

  await closeApp()
  await openApp(databaseName)

  await expectEventually(() => {
    expect(container.querySelector('li')?.textContent).toContain('Pessoa Teste')
    expect(container.querySelector('li')?.textContent).toContain('Aguardando sincronização')
  })
})

it('salva uma pessoa sem nome pela mesma tela', async () => {
  await openApp(randomUUID())
  await submit()

  await expectEventually(() => {
    expect(container.querySelector('li')?.textContent ?? '').toContain('Pessoa não identificada')
    expect(container.querySelector('li')?.textContent).toContain('Aguardando sincronização')
  })
})

it('só libera o cadastro quando a aplicação está pronta para reabrir sem conexão', async () => {
  const readiness = Promise.withResolvers<void>()
  await openApp(randomUUID(), () => readiness.promise)

  expect(container.textContent).toContain('Preparando o uso sem conexão…')
  expect(container.querySelector('button')?.disabled).toBe(true)

  await act(async () => readiness.resolve())
  await expectEventually(() => expect(container.querySelector('button')?.disabled).toBe(false))
})

it('avisa quando a preparação offline falha e mantém o formulário bloqueado', async () => {
  await openApp(randomUUID(), () => Promise.reject(new Error('Falha na instalação')))

  await expectEventually(() => {
    expect(container.querySelector('[role="alert"]')?.textContent ?? '')
      .toContain('Não foi possível preparar o uso sem conexão.')
    expect(container.querySelector('button')?.disabled).toBe(true)
  })
})

it('sincroniza pela tela e usa a sessão em memória quando a rede retorna', async () => {
  const fetchOperation = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    const operation = JSON.parse(String(options?.body))
    return Response.json({
      operationId: operation.operationId,
      resourceId: operation.resourceId,
      status: 'confirmed',
      version: 1,
    })
  })
  vi.stubGlobal('fetch', fetchOperation)
  await openApp(randomUUID())
  await submit('Primeira Pessoa Sintética')
  await expectEventually(() => expect(container.querySelector('li')?.textContent).toContain('Primeira Pessoa Sintética'))

  const syncForm = container.querySelector<HTMLFormElement>('form[aria-labelledby="sync-heading"]')
  expect(syncForm).not.toBeNull()
  const credential = syncForm!.querySelector<HTMLInputElement>('input[type="password"]')!
  credential.value = 'credencial-sintetica'
  await act(async () => syncForm!.requestSubmit())
  await expectEventually(() => {
    expect(container.querySelector('li')?.textContent).toContain('Sincronizado')
    expect(fetchOperation).toHaveBeenCalledOnce()
  })
  expect(credential.value).toBe('')
  expect(fetchOperation.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer credencial-sintetica' })

  await submit('Segunda Pessoa Sintética')
  await expectEventually(() => expect(container.querySelector('li')?.textContent).toContain('Aguardando sincronização'))
  await act(async () => window.dispatchEvent(new Event('online')))
  await expectEventually(() => {
    expect(container.querySelector('li')?.textContent).toContain('Sincronizado')
    expect(fetchOperation).toHaveBeenCalledTimes(2)
  })
})

it('permite completar a identificação no dispositivo e recupera o cadastro ao reabrir', async () => {
  const databaseName = randomUUID()
  await openApp(databaseName)
  await submit('Nome Declarado')
  await expectEventually(() => expect(container.querySelector('li')?.textContent).toContain('Nome Declarado'))

  const edit = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Editar identificação')
  expect(edit).toBeDefined()
  await act(async () => edit!.click())
  const form = container.querySelector<HTMLFormElement>('form[aria-labelledby="identification-heading"]')!
  form.querySelector<HTMLInputElement>('input[name="fullName"]')!.value = 'Pessoa Sintética'
  form.querySelector<HTMLInputElement>('input[name="birthDate"]')!.value = '2000-02-29'
  form.querySelector<HTMLSelectElement>('select[name="documentKind"]')!.value = 'rg'
  form.querySelector<HTMLInputElement>('input[name="documentNumber"]')!.value = 'RG-1234'
  await act(async () => form.requestSubmit())
  await expectEventually(() => expect(container.querySelector('li')?.textContent).toContain('Identificação completa'))

  await closeApp()
  await openApp(databaseName)
  await expectEventually(() => {
    expect(container.querySelector('li')?.textContent).toContain('Pessoa Sintética')
    expect(container.querySelector('li')?.textContent).toContain('Aguardando sincronização')
  })
})

it('cria prontuário e atendimento para pessoa não identificada e recupera a ficha local', async () => {
  const databaseName = randomUUID()
  const medicationId = randomUUID()
  const catalog = vi.fn(async () => Response.json([{ id: medicationId, code: 'TESTE', name: 'Medicamento sintético', active: true }]))
  vi.stubGlobal('fetch', catalog)
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label)
  const click = async (label: string) => {
    await expectEventually(() => expect(button(label)).toBeDefined())
    await act(async () => button(label)!.click())
  }
  await openApp(databaseName, undefined, '/medicamentos')
  await expectEventually(() => expect(button('Sincronizar')?.disabled).toBe(false))
  container.querySelector<HTMLInputElement>('input[name="credential"]')!.value = 'sintético'
  await click('Sincronizar')
  await expectEventually(() => expect(container.textContent).toContain('Catálogo de medicamentos atualizado.'))
  await submit()
  await expectEventually(() => expect(container.querySelector('li')?.textContent).toContain('Pessoa não identificada'))
  await click('Abrir prontuário')
  await click('Criar prontuário')
  await expectEventually(() => expect(container.querySelector('textarea[name="notes"]')).not.toBeNull())
  container.querySelector<HTMLTextAreaElement>('textarea[name="notes"]')!.value = 'Ocorrência de verificação sintética'
  await click('Salvar atendimento')
  await expectEventually(() => expect(container.textContent).toContain('Ocorrência de verificação sintética'))
  const field = (name: string, value: string) => {
    container.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)!.value = value
  }
  await expectEventually(() => expect(button('Salvar avaliação')).toBeDefined())
  for (const [name, min, max] of [['glasgowEye', '1', '4'], ['glasgowVerbal', '1', '5'], ['glasgowMotor', '1', '6'], ['temperature', '0', '100']]) {
    const measurement = container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!
    expect(measurement.min).toBe(min)
    expect(measurement.max).toBe(max)
    measurement.value = String(Number(min) - 1)
    expect(measurement.checkValidity()).toBe(false)
    measurement.value = String(Number(max))
    expect(measurement.checkValidity()).toBe(true)
    measurement.value = ''
  }
  field('heartRate', '78')
  field('glasgowEye', '4')
  await click('Salvar avaliação')
  await expectEventually(() => expect(container.textContent).toContain('Frequência cardíaca (bpm) 78'))
  field('protocolCode', 'START')
  field('classificationCode', 'Classificação sintética')
  await click('Salvar triagem')
  await expectEventually(() => expect(container.textContent).toContain('Classificação sintética'))
  field('medicationId', medicationId)
  field('quantity', '0.5')
  field('unit', 'unidade de teste')
  field('route', 'via informada')
  await click('Salvar administração')
  await expectEventually(() => expect(container.textContent).toContain('0.5 unidade de teste'))
  expect(catalog).toHaveBeenCalledOnce()

  await closeApp()
  await openApp(databaseName)
  await click('Abrir prontuário')
  await expectEventually(() => {
    expect(container.textContent).toContain('Ocorrência de verificação sintética')
    expect(container.textContent).toContain('Sinais vitais e Glasgow')
    expect(container.textContent).toContain('Identificação pendente')
    expect(container.textContent).toContain('Frequência cardíaca (bpm) 78')
    expect(container.textContent).toContain('Classificação sintética')
    expect(container.textContent).toContain('0.5 unidade de teste')
  })
})
