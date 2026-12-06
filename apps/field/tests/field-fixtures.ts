import { randomUUID } from 'node:crypto'
import { registerProvisionalPerson } from '../src/features/people/register-provisional-person.ts'
import type { ClinicalFields, ClinicalResource } from '../src/storage/clinical-database.ts'
import type { ProvisionalPerson } from '../src/storage/field-database.ts'
import { removeFieldProfile, writeFieldProfile, type FieldProfile } from '../src/storage/field-profile.ts'
import { committedWrite } from '../src/storage/indexed-db.ts'

export async function activateTestProfile(database: IDBDatabase, professionalId = 'professional-a', displayName = 'Profissional de Teste') {
  const profile: FieldProfile = { professionalId, displayName, activationId: randomUUID() }
  await writeFieldProfile(database, profile)
  return profile
}

export async function seedOwnedPerson(database: IDBDatabase, input: { declaredName?: string }, professionalId: string) {
  const profile = await activateTestProfile(database, professionalId)
  const person = await registerProvisionalPerson(database, input, profile)
  await removeFieldProfile(database, profile)
  return person
}

export async function seedLegacyPerson(database: IDBDatabase, fullName: string | null = null) {
  const person: ProvisionalPerson = { id: randomUUID(), fullName, identificationStatus: 'pending',
    confirmedVersion: null, syncStatus: 'pending', createdAt: '2026-12-04T15:03:00.000Z' }
  await committedWrite(database, ['people', 'outbox'], (transaction) => {
    transaction.objectStore('people').add(person)
    transaction.objectStore('outbox').add({
      operationId: randomUUID(), resourceType: 'person', resourceId: person.id, action: 'create',
      payload: { id: person.id, fullName, identificationStatus: 'pending' }, baseVersion: null,
      status: 'pending', createdAt: person.createdAt, professionalId: null,
    })
  })
  return person
}

export async function seedLegacyClinicalEntry<K extends ClinicalResource>(database: IDBDatabase, store: string,
  resourceType: K, fields: ClinicalFields[K], prerequisiteOperationId: string) {
  const payload = { ...fields, id: randomUUID() }
  const operationId = randomUUID()
  const createdAt = '2026-12-04T15:04:00.000Z'
  await committedWrite(database, [store, 'outbox'], (transaction) => {
    transaction.objectStore(store).add({ ...payload, createdAt, confirmedVersion: null, syncStatus: 'pending' })
    transaction.objectStore('outbox').add({ operationId, prerequisiteOperationId, resourceType, resourceId: payload.id,
      action: 'create', payload, baseVersion: null, status: 'pending', createdAt, professionalId: null })
  })
  return { resourceId: payload.id, operationId }
}
