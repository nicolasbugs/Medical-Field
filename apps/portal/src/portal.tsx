import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import './styles.css'

type Encounter = {
  id: string
  occurredAt: string
  personName?: string
  identificationStatus: string
}

type Delivery = { id: string; status: string }
type PendingDeliveryIntent = { idempotencyKey: string; encounterId: string; recipient: string; professionalId: string }
type PortalProps = { apiUrl?: string; accessToken?: string; sessionProfessionalId?: string; identityEndpoint?: string }
const deliveryIntentStoragePrefix = 'documents-pending-delivery-intent:'

function readPendingDeliveryIntent(professionalId: string): PendingDeliveryIntent | null {
  try {
    const stored = sessionStorage.getItem(`${deliveryIntentStoragePrefix}${professionalId}`)
    if (!stored) return null
    const intent = JSON.parse(stored) as Partial<PendingDeliveryIntent>
    if (!intent.idempotencyKey || !intent.encounterId || !intent.recipient || intent.professionalId !== professionalId) {
      throw new Error('invalid intent')
    }
    return intent as PendingDeliveryIntent
  } catch {
    sessionStorage.removeItem(`${deliveryIntentStoragePrefix}${professionalId}`)
    return null
  }
}

export function Portal({ apiUrl = import.meta.env.VITE_DOCUMENTS_API_URL ?? 'http://localhost:8082', accessToken = '',
  sessionProfessionalId = '',
  identityEndpoint = '/api/identity/auth/login' }: PortalProps) {
  const [pendingIntent, setPendingIntent] = useState<PendingDeliveryIntent | null>(null)
  const [token, setToken] = useState(accessToken)
  const [sessionName, setSessionName] = useState(accessToken ? 'Profissional autenticado' : '')
  const [professionalId, setProfessionalId] = useState(sessionProfessionalId)
  const [authMessage, setAuthMessage] = useState('')
  const [encounters, setEncounters] = useState<Encounter[]>([])
  const [selectedId, setSelectedId] = useState(pendingIntent?.encounterId ?? '')
  const [recipient, setRecipient] = useState(pendingIntent?.recipient ?? '')
  const [confirmed, setConfirmed] = useState(Boolean(pendingIntent))
  const [sendIdempotencyKey, setSendIdempotencyKey] = useState(pendingIntent?.idempotencyKey ?? '')
  const [intentLocked, setIntentLocked] = useState(Boolean(pendingIntent))
  const [message, setMessage] = useState(pendingIntent ? 'Envio pendente. Os dados da mesma intenção foram restaurados.' : '')
  const [busy, setBusy] = useState(false)
  const sessionGeneration = useRef(0)
  const sessionRequests = useRef<AbortController | null>(null)

  useEffect(() => () => sessionRequests.current?.abort(), [])

  const request = useCallback(async (path: string, options: RequestInit = {}) => {
    const controller = sessionRequests.current ?? new AbortController()
    sessionRequests.current = controller
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    })
    controller.signal.throwIfAborted()
    if (!response.ok) throw new Error(response.status === 403 ? 'Sua sessão não tem permissão para essa ação.' : `A API respondeu ${response.status}.`)
    return response
  }, [apiUrl, token])

  useEffect(() => {
    if (!token.trim()) {
      setEncounters([])
      setBusy(false)
      if (!pendingIntent) setSelectedId('')
      return
    }
    let active = true
    setBusy(true)
    setMessage('Consultando atendimentos…')
    request('/atendimentos')
      .then((response) => response.json() as Promise<Encounter[]>)
      .then((items) => {
        if (!active) return
        setEncounters(items)
        setSelectedId((current) => current || items[0]?.id || '')
        setMessage(items.length ? '' : 'Nenhum atendimento confirmado encontrado.')
      })
      .catch((error: Error) => active && setMessage(error.message))
      .finally(() => active && setBusy(false))
    return () => { active = false }
  }, [pendingIntent, request, token])

  async function downloadPdf() {
    if (!selectedId) return
    const generation = sessionGeneration.current
    setBusy(true)
    setMessage('Gerando ficha…')
    try {
      const response = await request(`/atendimentos/${encodeURIComponent(selectedId)}/ficha.pdf`)
      const pdf = await response.blob()
      if (generation !== sessionGeneration.current) return
      const href = URL.createObjectURL(pdf)
      const link = document.createElement('a')
      link.href = href
      link.download = `ficha-atendimento-${selectedId}.pdf`
      link.click()
      URL.revokeObjectURL(href)
      setMessage('Ficha baixada.')
    } catch (error) {
      if (generation === sessionGeneration.current) setMessage((error as Error).message)
    } finally {
      if (generation === sessionGeneration.current) setBusy(false)
    }
  }

  async function loginProfessional(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true)
    setAuthMessage('')
    try {
      const response = await fetch(identityEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        body: JSON.stringify({
          kind: values.get('kind'), issuer: values.get('issuer'),
          number: values.get('number'), password: values.get('password'),
        }),
      })
      if (response.status === 401) {
        setAuthMessage('Registro profissional ou senha inválidos.')
        return
      }
      if (!response.ok) {
        setAuthMessage('Não foi possível autenticar. Tente novamente.')
        return
      }
      const result: unknown = await response.json()
      if (typeof result !== 'object' || result === null || !('accessToken' in result) ||
          typeof result.accessToken !== 'string' || !('displayName' in result) || typeof result.displayName !== 'string' ||
          !('professionalId' in result) || typeof result.professionalId !== 'string') {
        setAuthMessage('O serviço de identidade retornou uma sessão inválida.')
        return
      }
      sessionGeneration.current += 1
      setSessionName(result.displayName)
      const userIntent = readPendingDeliveryIntent(result.professionalId)
      setProfessionalId(result.professionalId)
      setPendingIntent(userIntent)
      setSelectedId(userIntent?.encounterId ?? '')
      setRecipient(userIntent?.recipient ?? '')
      setConfirmed(Boolean(userIntent))
      setSendIdempotencyKey(userIntent?.idempotencyKey ?? '')
      setIntentLocked(Boolean(userIntent))
      setMessage(userIntent ? 'Envio pendente. Os dados da mesma intenção foram restaurados.' : '')
      setToken(result.accessToken)
      form.reset()
    } catch {
      setAuthMessage('Não foi possível autenticar. Confira a conexão e tente novamente.')
    } finally {
      setBusy(false)
    }
  }

  function logout() {
    sessionGeneration.current += 1
    sessionRequests.current?.abort()
    sessionRequests.current = null
    setToken('')
    setSessionName('')
    setProfessionalId('')
    setEncounters([])
    setSelectedId('')
    setBusy(false)
  }

  async function sendPdf(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedId || !confirmed || !professionalId) return
    const generation = sessionGeneration.current
    setBusy(true)
    setMessage('Enviando ao capturador de e-mail…')
    const idempotencyKey = sendIdempotencyKey || crypto.randomUUID()
    if (!sendIdempotencyKey) {
      setSendIdempotencyKey(idempotencyKey)
      sessionStorage.setItem(`${deliveryIntentStoragePrefix}${professionalId}`, JSON.stringify({
        idempotencyKey, encounterId: selectedId, recipient, professionalId,
      }))
    }
    setIntentLocked(true)
    try {
      const response = await request(`/atendimentos/${encodeURIComponent(selectedId)}/envios`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ recipient, confirmRecipient: confirmed }),
      })
      const delivery = await response.json() as Delivery
      if (generation !== sessionGeneration.current) return
      if (delivery.status === 'accepted') {
        setMessage('E-mail aceito pelo servidor de testes.')
        setSendIdempotencyKey('')
        setIntentLocked(false)
        sessionStorage.removeItem(`${deliveryIntentStoragePrefix}${professionalId}`)
        setPendingIntent(null)
        setRecipient('')
        setConfirmed(false)
      } else if (delivery.status === 'pending' || delivery.status === 'unknown') {
        setMessage(`Envio ${delivery.status === 'pending' ? 'pendente' : 'sem confirmação'}. Repetir consulta com esta chave não envia outra mensagem.`)
      } else {
        setMessage(`Resultado do envio: ${delivery.status}.`)
        setSendIdempotencyKey('')
        setIntentLocked(false)
        sessionStorage.removeItem(`${deliveryIntentStoragePrefix}${professionalId}`)
        setPendingIntent(null)
      }
    } catch (error) {
      if (generation === sessionGeneration.current) {
        setMessage((error as Error).message)
        setIntentLocked(true)
      }
    } finally {
      if (generation === sessionGeneration.current) setBusy(false)
    }
  }

  const selected = encounters.find((encounter) => encounter.id === selectedId)

  return (
    <main className="portal-shell">
      <header className="portal-header">
        <div className="brand-mark" aria-hidden="true">MF</div>
        <div><p className="eyebrow">Medical-Field · Portal</p><h1>Fichas de atendimento</h1></div>
      </header>
      <section className="session-panel" aria-labelledby="session-title">
        <h2 id="session-title">Sessão profissional</h2>
        {token ? (
          <div>
            <p role="status">Sessão de {sessionName} ativa.</p>
            <button type="button" className="secondary-button" onClick={logout}>Encerrar sessão</button>
          </div>
        ) : (
          <form onSubmit={loginProfessional} aria-labelledby="login-heading">
            <h3 id="login-heading">Entrar</h3>
            <label htmlFor="login-kind">Registro profissional</label>
            <select id="login-kind" name="kind" defaultValue="crm" disabled={busy}>
              <option value="crm">CRM</option>
              <option value="coren">COREN</option>
              <option value="rescuer">Identificação de socorrista</option>
            </select>
            <label htmlFor="login-issuer">Emissor</label>
            <input id="login-issuer" name="issuer" autoComplete="organization" required disabled={busy} />
            <label htmlFor="login-number">Número do registro</label>
            <input id="login-number" name="number" autoComplete="username" required disabled={busy} />
            <label htmlFor="login-password">Senha</label>
            <input id="login-password" name="password" type="password" autoComplete="current-password"
              minLength={12} required disabled={busy} />
            <button type="submit" className="secondary-button session-submit" disabled={busy}>
              {busy ? 'Autenticando…' : 'Entrar'}
            </button>
            <p role="alert">{authMessage}</p>
          </form>
        )}
        <p>O token da sessão fica somente nesta página.</p>
      </section>
      {token ? <>
      <section className="records-panel" aria-labelledby="records-title">
        <div className="section-heading"><div><p className="eyebrow">Consulta clínica</p><h2 id="records-title">Atendimentos confirmados</h2></div>
          <span className="count-pill">{encounters.length} registros</span></div>
        {encounters.length > 0 && <label htmlFor="encounter-select">Atendimento</label>}
        {encounters.length > 0 && <select id="encounter-select" value={selectedId} disabled={intentLocked || busy}
          onChange={(event) => setSelectedId(event.target.value)}>
          {encounters.map((encounter) => <option key={encounter.id} value={encounter.id}>
            {encounter.personName || 'Pessoa não identificada'} · {new Date(encounter.occurredAt).toLocaleString('pt-BR')}
          </option>)}
        </select>}
        {selected && <div className="encounter-summary"><span className="status-dot" />
          <div><strong>{selected.personName || 'Pessoa não identificada'}</strong>
            <span>{selected.identificationStatus === 'pending' ? 'Identificação pendente' : 'Identificação completa'} · {new Date(selected.occurredAt).toLocaleString('pt-BR')}</span></div>
        </div>}
        <button type="button" className="secondary-button" disabled={!selectedId || busy} onClick={downloadPdf}>Baixar ficha PDF</button>
      </section>
      <section className="send-panel" aria-labelledby="send-title">
        <p className="eyebrow">Entrega de teste</p><h2 id="send-title">Enviar ficha por e-mail</h2>
        <form onSubmit={sendPdf}>
          <label htmlFor="recipient">E-mail do destinatário</label>
          <input id="recipient" type="email" required value={recipient} disabled={intentLocked || busy}
            onChange={(event) => setRecipient(event.target.value)} placeholder="nome@exemplo.com" />
          <label className="confirmation"><input type="checkbox" checked={confirmed} disabled={intentLocked || busy}
            onChange={(event) => setConfirmed(event.target.checked)} />
            <span>Confirmei o endereço e autorizo o envio desta ficha.</span></label>
          <button type="submit" className="primary-button" disabled={!selectedId || !recipient || !confirmed || busy}>Confirmar e enviar ficha</button>
        </form>
        <p className="capture-note"><span aria-hidden="true">ⓘ</span> O endereço recebe a mensagem apenas no capturador SMTP local de testes.</p>
      </section>
      </> : <p role="status">Entre para consultar atendimentos e fichas.</p>}
      <p className="feedback" role={message.includes('não tem permissão') || message.includes('responde') ? 'alert' : 'status'} aria-live="polite">{message}</p>
    </main>
  )
}
