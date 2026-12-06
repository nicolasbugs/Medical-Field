import { useState, type FormEvent } from 'react'

import type { ProvisionalPerson } from '../../storage/field-database.ts'
import type { FieldProfile } from '../../storage/field-profile.ts'
import { editPersonIdentification, InvalidIdentificationError } from './edit-person-identification.ts'

export function PersonIdentificationForm({ database, person, onSaved, onClose, profile }: {
  database: IDBDatabase
  person: ProvisionalPerson
  profile: FieldProfile
  onSaved: (person: ProvisionalPerson) => void
  onClose: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const form = new FormData(event.currentTarget)
    const field = (name: string) => String(form.get(name) ?? '')
    setSaving(true)
    setError('')
    try {
      onSaved(await editPersonIdentification(database, person.id, {
        fullName: field('fullName'), birthDate: field('birthDate'),
        documentKind: field('documentKind'), documentNumber: field('documentNumber'),
      }, profile))
    } catch (error) {
      setError(error instanceof InvalidIdentificationError ? error.message : 'Não foi possível salvar a identificação.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="panel identification-panel" aria-labelledby="identification-heading">
      <h2 id="identification-heading">Editar identificação</h2>
      <form onSubmit={save} aria-labelledby="identification-heading">
        <div className="field">
          <label htmlFor="identification-name">Nome completo ou declarado</label>
          <input id="identification-name" name="fullName" defaultValue={person.fullName ?? ''} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="identification-birth-date">Data de nascimento</label>
          <input id="identification-birth-date" name="birthDate" type="date" defaultValue={person.birthDate ?? ''} />
        </div>
        <div className="field">
          <label htmlFor="identification-document-kind">Tipo de documento</label>
          <select id="identification-document-kind" name="documentKind" defaultValue={person.documentKind ?? ''}>
            <option value="">Não informado</option>
            <option value="cpf">CPF</option>
            <option value="rg">RG</option>
            <option value="passport">Passaporte</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="identification-document-number">Número do documento</label>
          <input id="identification-document-number" name="documentNumber" defaultValue={person.documentNumber ?? ''} autoComplete="off" />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="identification-actions">
          <button type="submit" disabled={saving}>{saving ? 'Salvando…' : 'Salvar identificação'}</button>
          <button type="button" className="secondary-button" onClick={onClose} disabled={saving}>Cancelar</button>
        </div>
      </form>
    </section>
  )
}
