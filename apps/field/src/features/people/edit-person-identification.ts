import { writePersonIdentification, type PersonIdentification } from '../../storage/field-database.ts'
import type { FieldProfile } from '../../storage/field-profile.ts'

export class InvalidIdentificationError extends Error {}

export async function editPersonIdentification(
  database: IDBDatabase,
  personId: string,
  input: { fullName: string; birthDate?: string; documentKind?: string; documentNumber?: string },
  profile: FieldProfile,
) {
  const fullName = input.fullName.trim() || null
  const birthDate = input.birthDate?.trim() || null
  if (birthDate) {
    const parsed = new Date(`${birthDate}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || birthDate.startsWith('0000') ||
        Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birthDate) {
      throw new InvalidIdentificationError('Data de nascimento inválida.')
    }
  }

  const documentKind = input.documentKind || null
  if (documentKind !== null && documentKind !== 'cpf' && documentKind !== 'rg' && documentKind !== 'passport') {
    throw new InvalidIdentificationError('Selecione um tipo de documento válido.')
  }
  const rawNumber = input.documentNumber?.trim() || null
  if (Boolean(rawNumber) !== Boolean(documentKind)) {
    throw new InvalidIdentificationError('Informe o tipo e o número do documento.')
  }
  const documentNumber = rawNumber?.replace(/[\s.-]/g, '').toUpperCase() ?? null
  if (documentKind && !(documentKind === 'cpf' ? /^\d{11}$/ : /^[A-Z0-9]+$/).test(documentNumber ?? '')) {
    throw new InvalidIdentificationError('Número de documento inválido.')
  }

  const identification: PersonIdentification = {
    fullName, birthDate, documentKind, documentNumber,
    identificationStatus: fullName && birthDate && documentNumber ? 'identified' : 'pending',
  }
  return writePersonIdentification(
    database, personId, identification, crypto.randomUUID(), new Date().toISOString(), profile,
  )
}
