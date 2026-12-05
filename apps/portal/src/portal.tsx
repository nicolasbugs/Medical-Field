import { useCallback, useEffect, useState, type FormEvent } from 'react'
import './styles.css'

type Encounter = {
  id: string
  occurredAt: string
  personName?: string
  identificationStatus: string
}

type Delivery = { id: string; status: string }
type PendingDeliveryIntent = { idempotencyKey: string; encounterId: string; recipient: string }
type PortalProps = { apiUrl?: string; accessToken?: string }
const deliveryIntentStorageKey = 'documents-pending-delivery-intent'

function readPendingDeliveryIntent(): PendingDeliveryIntent | null {
  try {
    const stored = sessionStorage.getItem(deliveryIntentStorageKey)
    if (!stored) return null
    const intent = JSON.parse(stored) as Partial<PendingDeliveryIntent>
    if (!intent.idempotencyKey || !intent.encounterId || !intent.recipient) throw new Error('invalid intent')
    return intent as PendingDeliveryIntent
  } catch {
    sessionStorage.removeItem(deliveryIntentStorageKey)
    return null
  }
}

export function Portal({ apiUrl = import.meta.env.VITE_DOCUMENTS_API_URL ?? 'http://localhost:8082', accessToken = '' }: PortalProps) {
  const [pendingIntent] = useState(readPendingDeliveryIntent)
  const [token, setToken] = useState(accessToken)
  const [tokenDraft, setTokenDraft] = useState(accessToken)
  const [encounters, setEncounters] = useState<Encounter[]>([])
  const [selectedId, setSelectedId] = useState(pendingIntent?.encounterId ?? '')
  const [recipient, setRecipient] = useState(pendingIntent?.recipient ?? '')
  const [confirmed, setConfirmed] = useState(Boolean(pendingIntent))
  const [sendIdempotencyKey, setSendIdempotencyKey] = useState(pendingIntent?.idempotencyKey ?? '')
  const [intentLocked, setIntentLocked] = useState(Boolean(pendingIntent))
  const [message, setMessage] = useState(pendingIntent ? 'Envio pendente. Os dados da mesma intenção foram restaurados.' : '')
  const [busy, setBusy] = useState(false)

  const request = useCallback(async (path: string, options: RequestInit = {}) => {
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
    })
    if (!response.ok) throw new Error(response.status === 403 ? 'Sua sessão não tem permissão para essa ação.' : `A API respondeu ${response.status}.`)
    return response
  }, [apiUrl, token])

  useEffect(() => {
    if (!token.trim()) {
      setEncounters([])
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
    setBusy(true)
    setMessage('Gerando ficha…')
    try {
      const response = await request(`/atendimentos/${encodeURIComponent(selectedId)}/ficha.pdf`)
      const pdf = await response.blob()
      const href = URL.createObjectURL(pdf)
      const link = document.createElement('a')
      link.href = href
      link.download = `ficha-atendimento-${selectedId}.pdf`
      link.click()
      URL.revokeObjectURL(href)
      setMessage('Ficha baixada.')
    } catch (error) {
      setMessage((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function applySession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setToken(tokenDraft.trim())
  }

  async function sendPdf(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedId || !confirmed) return
    setBusy(true)
    setMessage('Enviando ao capturador de e-mail…')
    const idempotencyKey = sendIdempotencyKey || crypto.randomUUID()
    if (!sendIdempotencyKey) {
      setSendIdempotencyKey(idempotencyKey)
      sessionStorage.setItem(deliveryIntentStorageKey, JSON.stringify({
        idempotencyKey, encounterId: selectedId, recipient,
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
      if (delivery.status === 'accepted') {
        setMessage('E-mail aceito pelo servidor de testes.')
        setSendIdempotencyKey('')
        setIntentLocked(false)
        sessionStorage.removeItem(deliveryIntentStorageKey)
        setRecipient('')
        setConfirmed(false)
      } else if (delivery.status === 'pending' || delivery.status === 'unknown') {
        setMessage(`Envio ${delivery.status === 'pending' ? 'pendente' : 'sem confirmação'}. Repetir consulta com esta chave não envia outra mensagem.`)
      } else {
        setMessage(`Resultado do envio: ${delivery.status}.`)
        setSendIdempotencyKey('')
        setIntentLocked(false)
        sessionStorage.removeItem(deliveryIntentStorageKey)
      }
    } catch (error) {
      setMessage((error as Error).message)
      setIntentLocked(true)
    } finally {
      setBusy(false)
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
        <form onSubmit={applySession}>
          <label htmlFor="session-token">Token fornecido pelo serviço de identidade</label>
          <input id="session-token" type="password" autoComplete="off" value={tokenDraft}
            onChange={(event) => setTokenDraft(event.target.value)} placeholder="Cole o token da sessão" />
          <button type="submit" className="secondary-button session-submit">Consultar com esta sessão</button>
        </form>
        <p>O token fica somente nesta página e é enviado à API clínica e de documentos.</p>
      </section>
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
      <p className="feedback" role={message.includes('não tem permissão') || message.includes('responde') ? 'alert' : 'status'} aria-live="polite">{message}</p>
    </main>
  )
}
