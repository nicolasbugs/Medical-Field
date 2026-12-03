import { useEffect, useState, type FormEvent } from 'react'

import { registerProvisionalPerson } from './features/people/register-provisional-person.ts'
import { openFieldDatabase, readPeople, type ProvisionalPerson } from './storage/field-database.ts'

type LocalState =
  | { status: 'preparing' | 'offline-error' | 'loading' | 'error' }
  | { status: 'ready'; database: IDBDatabase; people: ProvisionalPerson[] }

const savedMessage = 'Salvo no dispositivo. Aguardando sincronização.'
const savedAt = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'UTC',
})

export function App({ databaseName, prepareOffline }: {
  databaseName: string
  prepareOffline?: () => Promise<void>
}) {
  const [local, setLocal] = useState<LocalState>({ status: prepareOffline ? 'preparing' : 'loading' })
  const [submission, setSubmission] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')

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
                    </div>
                    <span className="pending">Aguardando sincronização</span>
                  </li>
                ))}
              </ul>
            )
          )}
        </section>
      </main>
    </>
  )
}
