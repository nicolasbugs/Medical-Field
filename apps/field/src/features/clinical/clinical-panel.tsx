import { useEffect, useState, type FormEvent } from 'react'

import { readClinicalEntries, readMedicationCatalog, saveClinicalEntry, type CatalogMedication,
  type ClinicalEntry, type ClinicalFields, type ClinicalResource } from '../../storage/clinical-database.ts'
import type { ProvisionalPerson } from '../../storage/field-database.ts'
import type { FieldProfile } from '../../storage/field-profile.ts'
import { assessmentFields, ClinicalEntryForms } from './clinical-entry-forms.tsx'

type History = { record?: ClinicalEntry<'medical-record'>; encounters: ClinicalEntry<'encounter'>[]; medications: CatalogMedication[] }
type Details = { assessments: ClinicalEntry<'assessment'>[]; triage: ClinicalEntry<'triage-assessment'>[];
  administrations: ClinicalEntry<'medication-administration'>[] }

const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' })
const formatInstant = (value: string) => `${dateFormat.format(new Date(value))} UTC`
const syncLabel = (status: 'pending' | 'synced') => status === 'synced' ? 'Sincronizado' : 'Aguardando sincronização'

export function ClinicalPanel({ database, person, syncRevision, close, profile }: {
  database: IDBDatabase
  person: ProvisionalPerson
  profile: FieldProfile
  syncRevision: number
  close: () => void
}) {
  const { professionalId } = profile
  const readOnly = !person.professionalId
  const owner = readOnly ? null : professionalId
  const [history, setHistory] = useState<History>()
  const [details, setDetails] = useState<Details>()
  const [encounterId, setEncounterId] = useState('')
  const [revision, setRevision] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const encounter = history?.encounters.find((item) => item.id === encounterId) ?? history?.encounters[0]
  const selectedId = encounter?.id

  useEffect(() => {
    let active = true
    async function readHistory() {
      try {
        const [[record], medications] = await Promise.all([
          readClinicalEntries(database, 'medical-record', person.id, owner), readMedicationCatalog(database),
        ])
        const encounters = record ? await readClinicalEntries(database, 'encounter', record.id, owner) : []
        if (active) setHistory({ record, encounters, medications })
      } catch {
        if (active) setError('Não foi possível abrir o prontuário local.')
      }
    }
    void readHistory()
    return () => { active = false }
  }, [database, person.id, owner, revision, syncRevision])

  useEffect(() => {
    setDetails(undefined)
    if (!selectedId) return
    let active = true
    Promise.all([
      readClinicalEntries(database, 'assessment', selectedId, owner),
      readClinicalEntries(database, 'triage-assessment', selectedId, owner),
      readClinicalEntries(database, 'medication-administration', selectedId, owner),
    ]).then(([assessments, triage, administrations]) => {
      if (active) setDetails({ assessments, triage, administrations })
    }).catch(() => {
      if (active) setError('Não foi possível consultar os registros do atendimento.')
    })
    return () => { active = false }
  }, [database, selectedId, owner, revision, syncRevision])

  async function save<K extends ClinicalResource>(resource: K, fields: ClinicalFields[K]): Promise<boolean> {
    if (saving || readOnly) return false
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const created = await saveClinicalEntry(database, resource, fields, profile)
      if (resource === 'encounter') setEncounterId(created.id)
      setRevision((previous) => previous + 1)
      setSaved(true)
      return true
    } catch {
      setError('Não foi possível gravar o registro clínico no dispositivo.')
      return false
    } finally {
      setSaving(false)
    }
  }

  async function createEncounter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!history?.record) return
    const form = event.currentTarget
    const notes = String(new FormData(form).get('notes') ?? '').trim()
    if (await save('encounter', { medicalRecordId: history.record.id, occurredAt: new Date().toISOString(), ...(notes ? { notes } : {}) })) form.reset()
  }

  return (
    <section className="panel clinical-panel" aria-labelledby="record-heading">
      <div className="clinical-panel-heading">
        <h2 id="record-heading">Prontuário de {person.fullName ?? 'pessoa não identificada'}</h2>
        <button type="button" className="secondary-button" onClick={close}>Fechar prontuário</button>
      </div>
      {readOnly && <p className="muted">Somente leitura · prontuário antigo sem autoria local</p>}
      <div role="status" className="confirmation">{saved ? 'Registro salvo no dispositivo.' : ''}</div>
      {error && <p role="alert" className="error">{error}</p>}
      {!history && !error && <p className="muted">Carregando prontuário…</p>}
      {history && !history.record && (readOnly ? <p>Nenhum prontuário antigo confirmado neste tablet.</p> : (
        <button type="button" disabled={saving} onClick={() => void save('medical-record', { personId: person.id })}>Criar prontuário</button>
      ))}
      {history?.record && (
        <>
          <p className="muted">{syncLabel(history.record.syncStatus)}</p>
          {!readOnly && <form onSubmit={createEncounter} aria-labelledby="new-encounter-heading">
            <h3 id="new-encounter-heading">Registrar atendimento</h3>
            <label className="field">Observações do atendimento (opcional)<textarea name="notes" rows={2} /></label>
            <button disabled={saving}>Salvar atendimento</button>
          </form>}
          {history.encounters.length > 0 && (
            <label className="field">Atendimentos locais
              <select value={selectedId} onChange={(event) => setEncounterId(event.target.value)}>
                {history.encounters.map((item) => <option value={item.id} key={item.id}>{item.notes || formatInstant(item.occurredAt)}</option>)}
              </select>
            </label>
          )}
        </>
      )}
      {encounter && history && (
        <>
          <p>{encounter.notes || 'Atendimento local'}</p>
          <p className="muted">{formatInstant(encounter.occurredAt)} · {syncLabel(encounter.syncStatus)}</p>
          {!readOnly && <ClinicalEntryForms key={encounter.id} encounterId={encounter.id} medications={history.medications} saving={saving} save={save} showError={setError} />}
          {details && (
            <section aria-labelledby="clinical-history-heading">
              <h3 id="clinical-history-heading">Registros deste atendimento</h3>
              {!details.assessments.length && !details.triage.length && !details.administrations.length && <p className="muted">Nenhum registro clínico salvo.</p>}
              <ul className="clinical-history">
                {details.assessments.map((item) => <li key={item.id}>
                  <strong>Avaliação</strong> · {formatInstant(item.observedAt)} · {syncLabel(item.syncStatus)}
                  <p>{assessmentFields.flatMap(([field, label]) => item[field] === undefined ? [] : [`${label} ${item[field]}`]).join(' · ')}</p>
                </li>)}
                {details.triage.map((item) => <li key={item.id}>
                  <strong>{item.protocolCode}</strong> · {item.classificationCode} · {formatInstant(item.assessedAt)} · {syncLabel(item.syncStatus)}
                </li>)}
                {details.administrations.map((item) => <li key={item.id}>
                  <strong>{item.medicationLabel}</strong> · {item.quantity} {item.unit} · {item.route} · {formatInstant(item.administeredAt)} · {syncLabel(item.syncStatus)}
                </li>)}
              </ul>
            </section>
          )}
        </>
      )}
    </section>
  )
}
