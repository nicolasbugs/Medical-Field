export function readRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function committedWrite(database: IDBDatabase, stores: string[], write: (transaction: IDBTransaction) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, 'readwrite')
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
