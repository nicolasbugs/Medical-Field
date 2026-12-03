const schemaVersion = 1

export type ProvisionalPerson = {
  id: string
  identificationStatus: 'pending'
  fullName: string | null
  confirmedVersion: null
  syncStatus: 'pending'
  createdAt: string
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

export function writePersonCreation(
  database: IDBDatabase,
  person: { id: string },
  operation: { operationId: string },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(['people', 'outbox'], 'readwrite')
    let writeError: unknown
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => {
      reject(writeError ?? transaction.error ?? new DOMException('A gravação local foi interrompida.', 'AbortError'))
    }

    try {
      transaction.objectStore('people').add(person)
      transaction.objectStore('outbox').add(operation)
    } catch (error) {
      writeError = error
      transaction.abort()
    }
  })
}
