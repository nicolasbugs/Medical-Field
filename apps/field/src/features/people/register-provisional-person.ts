import { writePersonCreation, type PendingPersonCreation, type ProvisionalPerson } from '../../storage/field-database.ts'
import type { FieldProfile } from '../../storage/field-profile.ts'

export async function registerProvisionalPerson(
  database: IDBDatabase,
  { declaredName }: { declaredName?: string },
  profile: FieldProfile,
): Promise<ProvisionalPerson> {
  const { professionalId } = profile
  const person: ProvisionalPerson = {
    id: crypto.randomUUID(),
    identificationStatus: 'pending',
    fullName: declaredName?.trim() || null,
    confirmedVersion: null,
    syncStatus: 'pending',
    createdAt: new Date().toISOString(),
    professionalId,
  }

  const operation: PendingPersonCreation = {
    operationId: crypto.randomUUID(),
    resourceType: 'person',
    resourceId: person.id,
    action: 'create',
    payload: {
      id: person.id,
      identificationStatus: person.identificationStatus,
      fullName: person.fullName,
    },
    baseVersion: null,
    status: 'pending',
    createdAt: person.createdAt,
    professionalId,
  }

  await writePersonCreation(database, person, operation, profile)
  return person
}
