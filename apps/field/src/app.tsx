import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

import { ClinicalPanel } from './features/clinical/clinical-panel.tsx'
import { registerProvisionalPerson } from './features/people/register-provisional-person.ts'
import { PersonIdentificationForm } from './features/people/person-identification-form.tsx'
import { openFieldDatabase, readPeople, type ProvisionalPerson } from './storage/field-database.ts'
import { syncPendingPeople } from './sync/sync-pending-people.ts'
import { refreshMedicationCatalog } from './sync/refresh-medication-catalog.ts'

type LocalState =
  | { status: 'preparing' | 'offline-error' | 'loading' | 'error' }
  | { status: 'ready'; database: IDBDatabase; people: ProvisionalPerson[] }

const savedMessage = 'Salvo no dispositivo. Aguardando sincronização.'
const syncMessages = {
  session: 'Informe uma credencial válida para sincronizar. Os cadastros continuam no dispositivo.',
  retry: 'O envio foi interrompido. As alterações pendentes continuam no dispositivo.',
  conflict: 'Há cadastros em conflito. As alterações locais continuam pendentes.',
}
const savedAt = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'UTC',
})

export function App({ databaseName, prepareOffline, syncEndpoint = '/sync/operations', catalogEndpoint }: {
  databaseName: string
  prepareOffline?: () => Promise<void>
  syncEndpoint?: string
  catalogEndpoint?: string
}) {
  const [local, setLocal] = useState<LocalState>({ status: prepareOffline ? 'preparing' : 'loading' })
  const [submission, setSubmission] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [syncing, setSyncing] = useState(false)
  const [syncMessage, setSyncMessage] = useState('')
  const [editingId, setEditingId] = useState<string>()
  const [identificationSaved, setIdentificationSaved] = useState(false)
  const [clinicalPersonId, setClinicalPersonId] = useState<string>()
  const [clinicalRevision, setClinicalRevision] = useState(0)
  const sessionCredential = useRef('')
  const syncInProgress = useRef(false)
  const database = local.status === 'ready' ? local.database : undefined
  const editingPerson = local.status === 'ready' ? local.people.find((person) => person.id === editingId) : undefined
  const clinicalPerson = local.status === 'ready' ? local.people.find((person) => person.id === clinicalPersonId) : undefined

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

        const people = await readPeople(database)
        if (active) setLocal({ status: 'ready', database, people })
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

  const synchronize = useCallback(async (database: IDBDatabase, credential: string) => {
    if (syncInProgress.current) return
    syncInProgress.current = true
    setSyncing(true)
    setSyncMessage('')
    try {
      const result = await syncPendingPeople(database, syncEndpoint, credential)
      if (result.status === 'session') sessionCredential.current = ''
      const catalog = catalogEndpoint && (result.status === 'completed' || result.status === 'conflict')
        ? await refreshMedicationCatalog(database, catalogEndpoint, credential)
        : undefined
      if (catalog === 'session') sessionCredential.current = ''
      if (result.confirmed.length > 0 || catalog === 'completed') setClinicalRevision((revision) => revision + 1)

      if (result.confirmed.length > 0) {
        const people = await readPeople(database)
        setLocal((previous) => {
          if (previous.status !== 'ready' || previous.database !== database) return previous
          return { ...previous, people }
        })
        setSubmission((previous) => previous === 'saved' ? 'idle' : previous)
      }

      if (result.status === 'completed') {
        const confirmation = result.confirmed.length > 0 ? 'Sincronização concluída.' : 'Nenhum cadastro pendente.'
        const catalogMessage = catalog === 'completed' ? ' Catálogo de medicamentos atualizado.'
          : catalog === 'session' ? ' Informe uma credencial válida para atualizar o catálogo.'
            : catalog === 'retry' ? ' Não foi possível atualizar o catálogo.' : ''
        setSyncMessage(confirmation + catalogMessage)
      } else {
        setSyncMessage(syncMessages[result.status])
      }
    } catch {
      setSyncMessage('Não foi possível atualizar a lista local. Reabra o aplicativo para tentar novamente.')
    } finally {
      syncInProgress.current = false
      setSyncing(false)
    }
  }, [catalogEndpoint, syncEndpoint])

  useEffect(() => {
    if (!database) return
    function onReconnect() {
      if (sessionCredential.current && database) void synchronize(database, sessionCredential.current)
    }
    window.addEventListener('online', onReconnect)
    return () => window.removeEventListener('online', onReconnect)
  }, [database, synchronize])

  function sendPending(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!database || syncInProgress.current) return
    const form = event.currentTarget
    const entered = String(new FormData(form).get('credential') ?? '').trim()
    if (entered) sessionCredential.current = entered
    form.reset()
    void synchronize(database, sessionCredential.current)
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
    if (local.status !== 'ready' || submission === 'saving') return

    const form = event.currentTarget
    const declaredName = String(new FormData(form).get('declaredName') ?? '')
    setSubmission('saving')
    try {
      const person = await registerProvisionalPerson(local.database, { declaredName })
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
  const formDisabled = local.status !== 'ready' || saving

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
          {local.status === 'ready' && (
            local.people.length === 0 ? <p className="muted">Nenhum cadastro neste dispositivo.</p> : (
              <ul className="people">
                {local.people.map((person) => (
                  <li key={person.id}>
                    <div>
                      <strong>{person.fullName ?? 'Pessoa não identificada'}</strong>
                      <time dateTime={person.createdAt}>{savedAt.format(Date.parse(person.createdAt))} UTC</time>
                      <p className="muted identification-state">
                        {person.identificationStatus === 'identified' ? 'Identificação completa' : 'Identificação pendente'}
                      </p>
                    </div>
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
                  </li>
                ))}
              </ul>
            )
          )}
          {identificationSaved && <p role="status" className="confirmation">Identificação salva no dispositivo.</p>}
        </section>

        {database && editingPerson && (
          <PersonIdentificationForm key={editingPerson.id} database={database} person={editingPerson}
            onSaved={onIdentificationSaved} onClose={() => setEditingId(undefined)} />
        )}

        {database && clinicalPerson && <ClinicalPanel key={clinicalPerson.id} database={database} person={clinicalPerson}
          syncRevision={clinicalRevision} close={() => setClinicalPersonId(undefined)} />}

        <section className="panel sync-panel" aria-labelledby="sync-heading">
          <h2 id="sync-heading">Sincronização</h2>
          <form onSubmit={sendPending} aria-labelledby="sync-heading">
            <div className="field">
              <label htmlFor="sync-credential">Credencial de sincronização</label>
              <input id="sync-credential" name="credential" type="password" autoComplete="off" disabled={!database || syncing} />
            </div>
            <button type="submit" disabled={!database || syncing}>{syncing ? 'Sincronizando…' : 'Sincronizar'}</button>
          </form>
          <div className="feedback"><p role="status">{syncMessage}</p></div>
        </section>
      </main>
    </>
  )
}
