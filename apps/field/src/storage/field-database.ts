const schemaVersion = 1

export type ProvisionalPerson = {
  id: string
  identificationStatus: 'pending'
  fullName: string | null
  confirmedVersion: number | null
  syncStatus: 'pending' | 'synced'
  createdAt: string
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
}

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
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function readPeople(database: IDBDatabase): Promise<ProvisionalPerson[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction('people').objectStore('people').getAll()
    request.onsuccess = () => {
      const people: ProvisionalPerson[] = request.result
      resolve(people.sort((first, second) => second.createdAt.localeCompare(first.createdAt)))
    }
    request.onerror = () => reject(request.error)
  })
}

function writePeopleAndOutbox(database: IDBDatabase, write: (transaction: IDBTransaction) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(['people', 'outbox'], 'readwrite')
    let writeError: unknown
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => {
      reject(writeError ?? transaction.error ?? new DOMException('A gravação local foi interrompida.', 'AbortError'))
    }

    try {
      write(transaction)
    } catch (error) {
      writeError = error
      transaction.abort()
    }
  })
}

export function writePersonCreation(
  database: IDBDatabase,
  person: ProvisionalPerson,
  operation: PendingPersonCreation,
): Promise<void> {
  return writePeopleAndOutbox(database, (transaction) => {
    transaction.objectStore('people').add(person)
    transaction.objectStore('outbox').add(operation)
  })
}

export function readPendingPersonCreations(database: IDBDatabase): Promise<PendingPersonCreation[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction('outbox').objectStore('outbox').getAll()
    request.onsuccess = () => {
      const operations: PendingPersonCreation[] = request.result
      resolve(operations
        .filter((operation) => operation.status === 'pending' && operation.resourceType === 'person' && operation.action === 'create')
        .sort((first, second) => first.createdAt.localeCompare(second.createdAt)))
    }
    request.onerror = () => reject(request.error)
  })
}

export function confirmPersonCreation(database: IDBDatabase, receipt: PersonCreationReceipt): Promise<void> {
  return writePeopleAndOutbox(database, (transaction) => {
    const outbox = transaction.objectStore('outbox')
    const people = transaction.objectStore('people')
    const operation = outbox.get(receipt.operationId)
    operation.onsuccess = () => {
      const pending: PendingPersonCreation | undefined = operation.result
      if (!pending) return
      if (pending.resourceId !== receipt.resourceId) {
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
        people.put({ ...saved, confirmedVersion: receipt.version, syncStatus: 'synced' })
        outbox.delete(receipt.operationId)
      }
    }
  })
}
