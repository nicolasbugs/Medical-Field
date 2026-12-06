export function readRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function committedWrite(database: IDBDatabase, stores: string[], write: (transaction: IDBTransaction) => void,
  signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const transaction = database.transaction(stores, 'readwrite')
    let writeError: unknown
    function abort() {
      try { transaction.abort() } catch { /* The transaction has already completed. */ }
    }
    signal?.addEventListener('abort', abort, { once: true })
    transaction.oncomplete = () => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }
    transaction.onabort = () => {
      signal?.removeEventListener('abort', abort)
      reject(writeError ?? (signal?.aborted ? signal.reason : transaction.error) ??
        new DOMException('A gravação local foi interrompida.', 'AbortError'))
    }
    try {
      write(transaction)
    } catch (error) {
      writeError = error
      transaction.abort()
    }
  })
}
