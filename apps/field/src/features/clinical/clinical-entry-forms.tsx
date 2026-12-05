import type { FormEvent } from 'react'

import type { CatalogMedication, ClinicalFields, ClinicalResource } from '../../storage/clinical-database.ts'

export const assessmentFields = [
  ['systolic', 'Pressão sistólica (mmHg)', 0, undefined], ['diastolic', 'Pressão diastólica (mmHg)', 0, undefined],
  ['heartRate', 'Frequência cardíaca (bpm)', 0, undefined], ['respiratoryRate', 'Frequência respiratória (irpm)', 0, undefined],
  ['oxygenSaturation', 'Saturação de oxigênio (%)', 0, undefined], ['temperature', 'Temperatura (°C)', 0, 100],
  ['glasgowEye', 'Glasgow ocular', 1, 4], ['glasgowVerbal', 'Glasgow verbal', 1, 5], ['glasgowMotor', 'Glasgow motor', 1, 6],
] as const

export type SaveEntry = <K extends ClinicalResource>(kind: K, fields: ClinicalFields[K]) => Promise<boolean>

function text(data: FormData, name: string) {
  return String(data.get(name) ?? '').trim()
}

function localDateTime() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function ClinicalEntryForms({ encounterId, medications, saving, save, showError }: {
  encounterId: string
  medications: CatalogMedication[]
  saving: boolean
  save: SaveEntry
  showError: (message: string) => void
}) {
  async function assess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const values: Record<string, number> = {}
    for (const [field, label, min, max] of assessmentFields) {
      const raw = text(data, field)
      if (!raw) continue
      const value = Number(raw)
      if (!Number.isFinite(value) || value < min || (max !== undefined && value > max) ||
          (field.startsWith('glasgow') && !Number.isInteger(value))) {
        showError(`Valor inválido para ${label}.`)
        return
      }
      values[field] = value
    }
    if (!Object.keys(values).length) {
      showError('Informe ao menos uma aferição válida.')
      return
    }
    if (await save('assessment', { encounterId, observedAt: new Date().toISOString(), ...values })) form.reset()
  }

  async function triage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const protocolCode = text(data, 'protocolCode')
    const classificationCode = text(data, 'classificationCode')
    if ((protocolCode !== 'START' && protocolCode !== 'Manchester') || !classificationCode) {
      showError('Informe o protocolo e a classificação registrada.')
      return
    }
    if (await save('triage-assessment', { encounterId, protocolCode, classificationCode, assessedAt: new Date().toISOString() })) form.reset()
  }

  async function administer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const medication = medications.find((item) => item.id === text(data, 'medicationId'))
    const quantity = Number(text(data, 'quantity'))
    const unit = text(data, 'unit')
    const route = text(data, 'route')
    const when = new Date(text(data, 'administeredAt'))
    if (!medication || !Number.isFinite(quantity) || quantity <= 0 || !unit || !route || !Number.isFinite(when.getTime())) {
      showError('Informe medicamento, quantidade positiva, unidade, via e instante válidos.')
      return
    }
    if (await save('medication-administration', { encounterId, medicationId: medication.id, medicationLabel: medication.name,
      quantity, unit, route, administeredAt: when.toISOString() })) form.reset()
  }

  return (
    <div className="clinical-forms">
      <form onSubmit={assess} aria-labelledby="assessment-heading">
        <h3 id="assessment-heading">Sinais vitais e Glasgow</h3>
        <div className="clinical-fields">
          {assessmentFields.map(([field, label, min, max]) => (
            <label className="field" key={field}>{label}
              <input name={field} type="number" min={min} max={max} step={field.startsWith('glasgow') ? 1 : 'any'} />
            </label>
          ))}
        </div>
        <button disabled={saving}>Salvar avaliação</button>
      </form>

      <form onSubmit={triage} aria-labelledby="triage-heading">
        <h3 id="triage-heading">Triagem</h3>
        <label className="field">Protocolo
          <select name="protocolCode"><option>Manchester</option><option>START</option></select>
        </label>
        <label className="field">Classificação informada<input name="classificationCode" required /></label>
        <button disabled={saving}>Salvar triagem</button>
      </form>

      <form onSubmit={administer} aria-labelledby="medication-administration-heading">
        <h3 id="medication-administration-heading">Administração de medicamento</h3>
        {!medications.length && <p className="muted">Sincronize o catálogo para selecionar um medicamento.</p>}
        <label className="field">Medicamento
          <select name="medicationId" required disabled={!medications.length} defaultValue="">
            <option value="" disabled>Selecione</option>
            {medications.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}
          </select>
        </label>
        <div className="clinical-fields">
          <label className="field">Quantidade<input name="quantity" type="number" step="any" min="0" required /></label>
          <label className="field">Unidade<input name="unit" required /></label>
          <label className="field">Via<input name="route" required /></label>
          <label className="field">Instante da administração (horário local)
            <input name="administeredAt" type="datetime-local" defaultValue={localDateTime()} required />
          </label>
        </div>
        <button disabled={saving || !medications.length}>Salvar administração</button>
      </form>
    </div>
  )
}
