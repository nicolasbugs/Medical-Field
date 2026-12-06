import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

import { ClinicalPanel } from './features/clinical/clinical-panel.tsx'
import { registerProvisionalPerson } from './features/people/register-provisional-person.ts'
import { PersonIdentificationForm } from './features/people/person-identification-form.tsx'
import { openFieldDatabase, readAllPendingOperations, readPeople, type ProvisionalPerson } from './storage/field-database.ts'
import { InactiveFieldProfileError, isFieldProfileRevoked, readFieldProfile, readStoredFieldProfile, removeFieldProfile,
  requireActiveFieldProfile, revokeFieldProfile, sameFieldProfile, writeFieldProfile, type FieldProfile } from './storage/field-profile.ts'
import { syncPendingPeople } from './sync/sync-pending-people.ts'
import { refreshMedicationCatalog } from './sync/refresh-medication-catalog.ts'

type LocalState =
  | { status: 'preparing' | 'offline-error' | 'loading' | 'error' }
  | { status: 'ready'; database: IDBDatabase; people: ProvisionalPerson[] }

const savedMessage = 'Salvo no dispositivo. Aguardando sincronização.'
const logoutError = 'Não foi possível remover o perfil local. Tente encerrar a sessão novamente antes de entregar o tablet.'
const syncMessages = {
  session: 'Entre novamente com conexão. Os cadastros continuam no dispositivo.',
  retry: 'O envio foi interrompido. As alterações pendentes continuam no dispositivo.',
  conflict: 'Há cadastros em conflito. As alterações locais continuam pendentes.',
  blocked: 'Há operações suas aguardando a confirmação de dependências. Elas permanecem no tablet.',
}
const savedAt = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'UTC',
})

const deviceStorageKey = 'medical-field-device-id'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(deviceStorageKey)
    if (existing && uuidPattern.test(existing)) return existing
    const generated = crypto.randomUUID()
    localStorage.setItem(deviceStorageKey, generated)
    return generated
  } catch {
    return ''
  }
}

export function App({ databaseName, prepareOffline, syncEndpoint = '/sync/operations', catalogEndpoint,
  identityEndpoint = '/api/identity/auth/login' }: {
  databaseName: string
  prepareOffline?: () => Promise<void>
  syncEndpoint?: string
  catalogEndpoint?: string
  identityEndpoint?: string
}) {
  const [local, setLocal] = useState<LocalState>({ status: prepareOffline ? 'preparing' : 'loading' })
  const [submission, setSubmission] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [syncing, setSyncing] = useState(false)
  const [syncMessage, setSyncMessage] = useState('')
  const [editingId, setEditingId] = useState<string>()
  const [identificationSaved, setIdentificationSaved] = useState(false)
  const [clinicalPersonId, setClinicalPersonId] = useState<string>()
  const [clinicalRevision, setClinicalRevision] = useState(0)
  const [sessionName, setSessionName] = useState('')
  const [profile, setProfile] = useState<FieldProfile>()
  const [authMessage, setAuthMessage] = useState('')
  const [authenticating, setAuthenticating] = useState(false)
  const [legacyCount, setLegacyCount] = useState(0)
  const [logoutRetry, setLogoutRetry] = useState<FieldProfile>()
  const [deviceId] = useState(getOrCreateDeviceId)
  const sessionCredential = useRef('')
  const activeSync = useRef<AbortController | null>(null)
  const authInProgress = useRef(false)
  const database = local.status === 'ready' ? local.database : undefined
  const professionalId = profile?.professionalId
  const visiblePeople = professionalId && local.status === 'ready'
    ? local.people.filter((person) => !person.professionalId || person.professionalId === professionalId) : []
  const editingPerson = visiblePeople.find((person) => person.id === editingId && person.professionalId === professionalId)
  const clinicalPerson = visiblePeople.find((person) => person.id === clinicalPersonId)
  const loginDisabled = !database || !deviceId || authenticating || syncing || Boolean(logoutRetry)

  useEffect(() => () => activeSync.current?.abort(), [])

  useEffect(() => {
    let active = true
    let database: IDBDatabase | undefined

    async function loadPeople() {
      if (prepareOffline) {
        setLocal({ status: 'preparing' })
        try {
          await prepareOffline()
        } catch {
          if (active) setLocal({ status: 'offline-error' })
          return
        }
        if (!active) return
      }

      setLocal({ status: 'loading' })
      try {
        database = await openFieldDatabase(databaseName)
        if (!active) {
          database.close()
          return
        }

        const storedProfile = await readStoredFieldProfile(database)
        const activeProfile = storedProfile && !isFieldProfileRevoked(database, storedProfile) ? storedProfile : undefined
        const people = activeProfile ? await readPeople(database, activeProfile.professionalId) : []
        const pending = activeProfile ? await readAllPendingOperations(database) : []
        if (active) {
          setProfile(activeProfile)
          if (storedProfile && !activeProfile) {
            setLogoutRetry(storedProfile)
            setAuthMessage(logoutError)
          }
          setLocal({ status: 'ready', database, people })
          setLegacyCount(pending.filter((operation) => !operation.professionalId).length)
        }
      } catch {
        if (active) setLocal({ status: 'error' })
      }
    }

    void loadPeople()
    return () => {
      active = false
      database?.close()
    }
  }, [databaseName, prepareOffline])

  const clearSession = useCallback((database: IDBDatabase) => {
    activeSync.current?.abort()
    activeSync.current = null
    setSyncing(false)
    setSyncMessage('')
    sessionCredential.current = ''
    setSessionName('')
    setProfile(undefined)
    setLocal({ status: 'ready', database, people: [] })
    setEditingId(undefined)
    setClinicalPersonId(undefined)
    setSubmission('idle')
    setIdentificationSaved(false)
    setLegacyCount(0)
  }, [])

  useEffect(() => {
    if (!database || !profile) return
    let active = true
    const revalidateProfile = async () => {
      try {
        if (sameFieldProfile(await readFieldProfile(database), profile)) return
      } catch { /* A profile that cannot be checked is unavailable. */ }
      if (active) {
        clearSession(database)
        setAuthMessage('O perfil ativo mudou. Entre novamente para trabalhar neste tablet.')
      }
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') void revalidateProfile()
    }
    window.addEventListener('focus', revalidateProfile)
    window.addEventListener('storage', revalidateProfile)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      active = false
      window.removeEventListener('focus', revalidateProfile)
      window.removeEventListener('storage', revalidateProfile)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [clearSession, database, profile])

  const synchronize = useCallback(async (database: IDBDatabase, credential: string, profile: FieldProfile) => {
    if (activeSync.current) return
    const controller = new AbortController()
    activeSync.current = controller
    setSyncing(true)
    setSyncMessage('')
    try {
      const actorId = profile.professionalId
      const result = await syncPendingPeople(
        database, syncEndpoint, credential, profile, fetch, controller.signal,
      )
      if (controller.signal.aborted) return
      if (result.status === 'revoked') throw new InactiveFieldProfileError()
      if (result.status === 'session') {
        sessionCredential.current = ''
        setSessionName('')
      }
      await requireActiveFieldProfile(database, profile)
      const catalog = catalogEndpoint && result.status !== 'session' && result.status !== 'retry'
        ? await refreshMedicationCatalog(database, catalogEndpoint, credential, profile, fetch, controller.signal) : undefined
      if (controller.signal.aborted) return
      if (catalog === 'revoked') throw new InactiveFieldProfileError()
      if (catalog === 'session') {
        sessionCredential.current = ''
        setSessionName('')
      }
      if (result.confirmed.length > 0 || catalog === 'completed') setClinicalRevision((revision) => revision + 1)

      if (result.confirmed.length > 0) {
        const people = await readPeople(database, actorId)
        if (controller.signal.aborted) return
        setLocal((previous) => {
          if (previous.status !== 'ready' || previous.database !== database) return previous
          return { ...previous, people }
        })
        setSubmission((previous) => previous === 'saved' ? 'idle' : previous)
      }

      if (result.status === 'completed') {
        const confirmation = result.confirmed.length > 0 ? 'Sincronização concluída.' : 'Nenhum cadastro pendente deste perfil.'
        const catalogMessage = catalog === 'completed' ? ' Catálogo de medicamentos atualizado.'
          : catalog === 'session' ? ' Informe uma credencial válida para atualizar o catálogo.'
            : catalog === 'retry' ? ' Não foi possível atualizar o catálogo.' : ''
        setSyncMessage(confirmation + catalogMessage)
      } else {
        setSyncMessage(syncMessages[result.status])
      }
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof InactiveFieldProfileError) {
        clearSession(database)
        setAuthMessage('O perfil ativo mudou. Entre novamente para trabalhar neste tablet.')
      } else setSyncMessage('Não foi possível atualizar a lista local. Reabra o aplicativo para tentar novamente.')
    } finally {
      if (activeSync.current === controller) {
        activeSync.current = null
        setSyncing(false)
      }
    }
  }, [catalogEndpoint, clearSession, syncEndpoint])

  useEffect(() => {
    if (!database) return
    function onReconnect() {
      if (sessionCredential.current && database && profile) {
        void synchronize(database, sessionCredential.current, profile)
      }
    }
    window.addEventListener('online', onReconnect)
    return () => window.removeEventListener('online', onReconnect)
  }, [database, profile, synchronize])

  async function loginProfessional(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (authInProgress.current || loginDisabled || !database) return
    const form = event.currentTarget
    const values = new FormData(form)
    authInProgress.current = true
    setAuthenticating(true)
    setAuthMessage('')
    try {
      const response = await fetch(identityEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        body: JSON.stringify({
          kind: values.get('kind'),
          issuer: values.get('issuer'),
          number: values.get('number'),
          password: values.get('password'),
          deviceId,
        }),
      })
      if (response.status === 401) {
        setAuthMessage('Registro profissional ou senha inválidos.')
        return
      }
      if (!response.ok) {
        setAuthMessage('Não foi possível autenticar. Tente novamente com conexão.')
        return
      }
      const result: unknown = await response.json()
      if (typeof result !== 'object' || result === null || !('accessToken' in result) ||
          typeof result.accessToken !== 'string' || !result.accessToken.trim() || !('displayName' in result) ||
          typeof result.displayName !== 'string' || !result.displayName.trim() || !('professionalId' in result) ||
          typeof result.professionalId !== 'string' || !result.professionalId.trim()) {
        setAuthMessage('O serviço de identidade retornou uma sessão inválida.')
        return
      }
      form.reset()
      await activateSession(database, result.accessToken, result.displayName, result.professionalId)
    } catch {
      setAuthMessage('Não foi possível autenticar. Confira a conexão e tente novamente.')
    } finally {
      authInProgress.current = false
      setAuthenticating(false)
    }
  }

  async function activateSession(database: IDBDatabase, token: string, displayName: string, actorId: string) {
    const nextProfile = { displayName, professionalId: actorId, activationId: crypto.randomUUID() }
    const [people, pending] = await Promise.all([readPeople(database, actorId), readAllPendingOperations(database)])
    await writeFieldProfile(database, nextProfile)
    setProfile(nextProfile)
    setLocal({ status: 'ready', database, people })
    setLegacyCount(pending.filter((operation) => !operation.professionalId).length)
    sessionCredential.current = token
    setSessionName(displayName)
    setAuthMessage('')
    void synchronize(database, token, nextProfile)
  }

  async function logoutProfessional() {
    const targetProfile = logoutRetry ?? profile
    if (!database || !targetProfile || authInProgress.current) return
    authInProgress.current = true
    setAuthenticating(true)
    clearSession(database)
    try {
      await revokeFieldProfile(database, targetProfile)
      await removeFieldProfile(database, targetProfile)
      setLogoutRetry(undefined)
      setAuthMessage('Sessão encerrada. Os registros locais permanecem no tablet.')
    } catch {
      setLogoutRetry(targetProfile)
      setAuthMessage(logoutError)
    } finally {
      authInProgress.current = false
      setAuthenticating(false)
    }
  }

  function sendPending(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!database || activeSync.current || !sessionCredential.current) return
    if (profile) void synchronize(database, sessionCredential.current, profile)
  }

  function onIdentificationSaved(updated: ProvisionalPerson) {
    setLocal((previous) => previous.status === 'ready'
      ? { ...previous, people: previous.people.map((person) => person.id === updated.id ? updated : person) }
      : previous)
    setEditingId(undefined)
    setIdentificationSaved(true)
  }

  async function savePerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile || local.status !== 'ready' || submission === 'saving') return

    const form = event.currentTarget
    const declaredName = String(new FormData(form).get('declaredName') ?? '')
    setSubmission('saving')
    try {
      const person = await registerProvisionalPerson(local.database, { declaredName }, profile)
      setLocal((previous) => {
        if (previous.status !== 'ready') return previous
        return { ...previous, people: [person, ...previous.people] }
      })
      form.reset()
      setSubmission('saved')
    } catch {
      setSubmission('error')
    }
  }

  const saving = submission === 'saving'
  const formDisabled = !professionalId || local.status !== 'ready' || saving

  return (
    <>
      <header className="topbar">
        <div className="page-width brand">
          <img src="/icons/medical-field-192.png" width="36" height="36" alt="" />
          <span>Medical-Field</span>
        </div>
      </header>
      <main className="page-width content">
        <section className="panel" aria-labelledby="registration-heading">
          <h1 id="registration-heading">Cadastro provisório</h1>
          {!profile && local.status === 'ready' && <p className="muted">Entre com conexão para liberar o trabalho no tablet.</p>}
          <form onSubmit={savePerson}>
            <div className="field">
              <label htmlFor="declared-name">Nome declarado (opcional)</label>
              <input id="declared-name" name="declaredName" type="text" autoComplete="off" disabled={formDisabled} />
            </div>
            <button type="submit" disabled={formDisabled}>{saving ? 'Salvando…' : 'Salvar cadastro'}</button>
          </form>
          <div className="feedback">
            <p role="status" className="confirmation">{submission === 'saved' ? savedMessage : ''}</p>
            {submission === 'error' && (
              <p role="alert" className="error">Não foi possível salvar o cadastro. Tente novamente.</p>
            )}
          </div>
        </section>

        <section className="panel" aria-labelledby="people-heading">
          <h2 id="people-heading">Cadastros locais</h2>
          {local.status === 'preparing' && <p className="muted">Preparando o uso sem conexão…</p>}
          {local.status === 'offline-error' && (
            <p role="alert" className="error">Não foi possível preparar o uso sem conexão. Reabra o aplicativo com internet para tentar novamente.</p>
          )}
          {local.status === 'loading' && <p className="muted">Carregando cadastros…</p>}
          {local.status === 'error' && (
            <p role="alert" className="error">Não foi possível abrir os cadastros deste dispositivo. Reabra o aplicativo para tentar novamente.</p>
          )}
          {local.status === 'ready' && profile && (
            visiblePeople.length === 0 ? <p className="muted">Nenhum cadastro disponível.</p> : (
              <ul className="people">
                {visiblePeople.map((person) => (
                  <li key={person.id}>
                    <div>
                      <strong>{person.fullName ?? 'Pessoa não identificada'}</strong>
                      <time dateTime={person.createdAt}>{savedAt.format(Date.parse(person.createdAt))} UTC</time>
                      <p className="muted identification-state">
                        {person.identificationStatus === 'identified' ? 'Identificação completa' : 'Identificação pendente'}
                      </p>
                    </div>
                    {!person.professionalId ? <>
                      <details>
                        <summary>Somente leitura · cadastro antigo sem autoria local</summary>
                        {person.birthDate && <p>Nascimento: {person.birthDate.split('-').reverse().join('/')}</p>}
                        {person.documentKind && <p>{person.documentKind.toUpperCase()}: {person.documentNumber}</p>}
                      </details>
                      <button type="button" className="secondary-button edit-identification" onClick={() => {
                        setEditingId(undefined)
                        setClinicalPersonId(person.id)
                      }}>Consultar prontuário</button>
                    </> : <>
                    {person.syncStatus === 'synced'
                      ? <span className="synced">Sincronizado</span>
                      : <span className="pending">Aguardando sincronização</span>}
                    <button type="button" className="secondary-button edit-identification" onClick={() => {
                      setClinicalPersonId(undefined)
                      setEditingId(person.id)
                      setIdentificationSaved(false)
                    }}>
                      Editar identificação
                    </button>
                    <button type="button" className="secondary-button edit-identification" onClick={() => {
                      setEditingId(undefined)
                      setClinicalPersonId(person.id)
                    }}>Abrir prontuário</button>
                    </>}
                  </li>
                ))}
              </ul>
            )
          )}
          {identificationSaved && <p role="status" className="confirmation">Identificação salva no dispositivo.</p>}
        </section>

        {database && profile && editingPerson && (
          <PersonIdentificationForm key={editingPerson.id} database={database} person={editingPerson}
            profile={profile}
            onSaved={onIdentificationSaved} onClose={() => setEditingId(undefined)} />
        )}

        {database && profile && clinicalPerson && <ClinicalPanel key={clinicalPerson.id} database={database} person={clinicalPerson}
          profile={profile}
          syncRevision={clinicalRevision} close={() => setClinicalPersonId(undefined)} />}

        <section className="panel sync-panel" aria-labelledby="sync-heading">
          <h2 id="sync-heading">Sincronização</h2>
          {legacyCount > 0 && <p role="status">{legacyCount === 1 ? '1 operação sem autoria bloqueada' : `${legacyCount} operações sem autoria bloqueadas`}.
            As operações antigas continuam no tablet.</p>}
          {profile && !sessionName && <div>
            <p role="status">Perfil de {profile.displayName} disponível offline. Entre com conexão para sincronizar.</p>
            <button type="button" onClick={() => void logoutProfessional()} disabled={authenticating}>Encerrar sessão</button>
          </div>}
          {!sessionName ? (
            <><form onSubmit={loginProfessional} aria-labelledby="login-heading">
              <h3 id="login-heading">Entrar para sincronizar</h3>
              <div className="field">
                <label htmlFor="login-kind">Registro profissional</label>
                <select id="login-kind" name="kind" defaultValue="rescuer" disabled={loginDisabled}>
                  <option value="rescuer">Identificação de socorrista</option>
                  <option value="crm">CRM</option>
                  <option value="coren">COREN</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="login-issuer">Emissor</label>
                <input id="login-issuer" name="issuer" autoComplete="organization" required disabled={loginDisabled} />
              </div>
              <div className="field">
                <label htmlFor="login-number">Número do registro</label>
                <input id="login-number" name="number" autoComplete="username" required disabled={loginDisabled} />
              </div>
              <div className="field">
                <label htmlFor="login-password">Senha</label>
                <input id="login-password" name="password" type="password" autoComplete="current-password"
                  minLength={12} required disabled={loginDisabled} />
              </div>
              <button type="submit" disabled={loginDisabled}>
                {authenticating ? 'Autenticando…' : 'Entrar'}
              </button>
              {!deviceId && <p role="alert" className="error">Este tablet precisa permitir o armazenamento local para identificar a unidade móvel com segurança.</p>}
              <p role="alert" className="error">{authMessage}</p>
            </form>
            {logoutRetry && <button type="button" onClick={() => void logoutProfessional()} disabled={authenticating}>Tentar encerrar novamente</button>}</>
          ) : (
            <div><p role="status">Sessão de {sessionName} ativa neste aplicativo.</p>
              <button type="button" onClick={() => void logoutProfessional()} disabled={authenticating}>Encerrar sessão</button></div>
          )}
          <form onSubmit={sendPending} aria-labelledby="sync-heading">
            <button type="submit" disabled={!database || syncing || !sessionName}>
              {syncing ? 'Sincronizando…' : 'Sincronizar'}
            </button>
          </form>
          <div className="feedback"><p role="status">{syncMessage}</p></div>
        </section>
      </main>
    </>
  )
}
