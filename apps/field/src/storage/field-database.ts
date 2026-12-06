import { createClinicalStores, type PendingClinicalCreation } from './clinical-database.ts'
import { fieldProfileStore, writeAsActiveProfile, type FieldProfile } from './field-profile.ts'

const schemaVersion = 4

export type PersonIdentification = {
  identificationStatus: 'pending' | 'identified'
  fullName: string | null
  birthDate?: string | null
  documentKind?: 'cpf' | 'rg' | 'passport' | null
  documentNumber?: string | null
}

export type ProvisionalPerson = PersonIdentification & {
  id: string
  confirmedVersion: number | null
  syncStatus: 'pending' | 'synced'
  createdAt: string
  professionalId?: string
}

export type PendingPersonCreation = {
  operationId: string
  resourceType: 'person'
  resourceId: string
  action: 'create'
  payload: Pick<ProvisionalPerson, 'id' | 'identificationStatus' | 'fullName'>
  baseVersion: null
  status: 'pending'
  createdAt: string
  professionalId?: string | null
}

type PendingIdentificationUpdate = Omit<PendingPersonCreation, 'action' | 'payload' | 'baseVersion'> & {
  action: 'update-identification'
  payload: PersonIdentification & { id: string }
  baseVersion: number | null
  previousOperationId?: string
}

export type PendingPersonOperation = PendingPersonCreation | PendingIdentificationUpdate
export type PendingOperation = PendingPersonOperation | PendingClinicalCreation

export type PersonCreationReceipt = {
  operationId: string
  resourceId: string
  status: 'confirmed'
  version: number
}

export function openFieldDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, schemaVersion)
    request.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) {
        request.result.createObjectStore('people', { keyPath: 'id' })
        request.result.createObjectStore('outbox', { keyPath: 'operationId' })
      }
      if (event.oldVersion < 2) {
        request.transaction!.objectStore('outbox').createIndex('resourceId', 'resourceId')
      }
      if (event.oldVersion < 3) createClinicalStores(request.result)
      if (event.oldVersion < 4) request.result.createObjectStore(fieldProfileStore)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function readPeople(database: IDBDatabase, professionalId?: string): Promise<ProvisionalPerson[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction('people').objectStore('people').getAll()
    request.onsuccess = () => {
      const people: ProvisionalPerson[] = request.result
      resolve(people.filter((person) => professionalId === undefined || person.professionalId === professionalId ||
        (!person.professionalId && person.syncStatus === 'synced' && typeof person.confirmedVersion === 'number'))
        .sort((first, second) => second.createdAt.localeCompare(first.createdAt)))
    }
    request.onerror = () => reject(request.error)
  })
}

export function writePersonCreation(
  database: IDBDatabase,
  person: ProvisionalPerson,
  operation: PendingPersonCreation,
  profile: FieldProfile,
): Promise<void> {
  return writeAsActiveProfile(database, ['people', 'outbox'], profile, (transaction) => {
    transaction.objectStore('people').add(person)
    transaction.objectStore('outbox').add(operation)
  })
}

export async function writePersonIdentification(
  database: IDBDatabase, id: string, identification: PersonIdentification, operationId: string, createdAt: string,
  profile: FieldProfile,
): Promise<ProvisionalPerson> {
  let updated: ProvisionalPerson | undefined
  await writeAsActiveProfile(database, ['people', 'outbox'], profile, (transaction) => {
    const people = transaction.objectStore('people')
    const outbox = transaction.objectStore('outbox')
    const person = people.get(id)
    person.onsuccess = () => {
      const saved: ProvisionalPerson | undefined = person.result
      if (!saved || saved.professionalId !== profile.professionalId) {
        transaction.abort()
        return
      }
      const pending = outbox.index('resourceId').getAll(id)
      pending.onsuccess = () => {
        const operations: PendingPersonOperation[] = pending.result
        const parents = new Set(operations.map(previousOperationId))
        const predecessor = operations.find((operation) => !parents.has(operation.operationId))
        if (!predecessor && saved.confirmedVersion === null) {
          transaction.abort()
          return
        }
        const operation: PendingIdentificationUpdate = {
          operationId, resourceId: id, resourceType: 'person', action: 'update-identification',
          payload: { id, ...identification }, baseVersion: predecessor ? null : saved.confirmedVersion,
          status: 'pending', createdAt,
          professionalId: profile.professionalId,
          ...(predecessor ? { previousOperationId: predecessor.operationId } : {}),
        }
        updated = { ...saved, ...identification, syncStatus: 'pending' }
        people.put(updated)
        outbox.add(operation)
      }
    }
  })
  return updated!
}

function previousOperationId(operation: PendingPersonOperation): string | undefined {
  return 'previousOperationId' in operation ? operation.previousOperationId : undefined
}

export function readReadyOperations(database: IDBDatabase): Promise<PendingOperation[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction('outbox').objectStore('outbox').getAll()
    request.onsuccess = () => {
      const operations: PendingOperation[] = request.result
      const queued = new Set(operations.map((operation) => operation.operationId))
      resolve(operations
        .filter((operation) => operation.resourceType === 'person' ? !previousOperationId(operation)
          : !operation.prerequisiteOperationId || !queued.has(operation.prerequisiteOperationId))
        .sort((first, second) => first.createdAt.localeCompare(second.createdAt)))
    }
    request.onerror = () => reject(request.error)
  })
}

export function readAllPendingOperations(database: IDBDatabase): Promise<PendingOperation[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction('outbox').objectStore('outbox').getAll()
    request.onsuccess = () => resolve(request.result as PendingOperation[])
    request.onerror = () => reject(request.error)
  })
}

export function confirmPersonOperation(database: IDBDatabase, receipt: PersonCreationReceipt, profile: FieldProfile,
  signal?: AbortSignal): Promise<void> {
  return writeAsActiveProfile(database, ['people', 'outbox'], profile, (transaction) => {
    const outbox = transaction.objectStore('outbox')
    const people = transaction.objectStore('people')
    const operation = outbox.get(receipt.operationId)
    operation.onsuccess = () => {
      const pending: PendingPersonOperation | undefined = operation.result
      if (!pending) return
      if (pending.resourceId !== receipt.resourceId || pending.professionalId !== profile.professionalId) {
        transaction.abort()
        return
      }
      const person = people.get(receipt.resourceId)
      person.onsuccess = () => {
        const saved: ProvisionalPerson | undefined = person.result
        if (!saved) {
          transaction.abort()
          return
        }
        const related = outbox.index('resourceId').getAll(receipt.resourceId)
        related.onsuccess = () => {
          const operations: PendingPersonOperation[] = related.result
          const successor = operations.find((item): item is PendingIdentificationUpdate =>
            item.action === 'update-identification' && item.previousOperationId === receipt.operationId)
          if (successor) {
            const { previousOperationId: _previous, ...ready } = successor
            outbox.put({ ...ready, baseVersion: receipt.version })
          }
          people.put({ ...saved, confirmedVersion: receipt.version, syncStatus: successor ? 'pending' : 'synced' })
          outbox.delete(receipt.operationId)
        }
      }
    }
  }, signal)
}
