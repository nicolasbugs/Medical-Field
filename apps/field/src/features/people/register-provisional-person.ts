import { writePersonCreation, type PendingPersonCreation, type ProvisionalPerson } from '../../storage/field-database.ts'

export async function registerProvisionalPerson(
  database: IDBDatabase,
  { declaredName }: { declaredName?: string } = {},
): Promise<ProvisionalPerson> {
  const person: ProvisionalPerson = {
    id: crypto.randomUUID(),
    identificationStatus: 'pending',
    fullName: declaredName?.trim() || null,
    confirmedVersion: null,
    syncStatus: 'pending',
    createdAt: new Date().toISOString(),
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
  }

  await writePersonCreation(database, person, operation)
  return person
}
