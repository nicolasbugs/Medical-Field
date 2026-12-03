export async function prepareOffline(): Promise<void> {
  const workers = navigator.serviceWorker
  if (!workers) throw new Error('Service worker indisponível.')
  if (workers.controller) return

  const registration = await workers.register('/sw.js')
  if (workers.controller) return

  const worker = registration.installing ?? registration.waiting ?? registration.active
  if (!worker) throw new Error('Serviço offline indisponível.')

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      workers.removeEventListener('controllerchange', checkStatus)
      worker.removeEventListener('statechange', checkStatus)
    }

    const checkStatus = () => {
      if (workers.controller) {
        cleanup()
        resolve()
      } else if (worker.state === 'redundant') {
        cleanup()
        reject(new Error('Falha ao instalar o serviço offline.'))
      }
    }

    workers.addEventListener('controllerchange', checkStatus)
    worker.addEventListener('statechange', checkStatus)
    checkStatus()
  })
}
