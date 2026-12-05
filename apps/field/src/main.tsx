import { createRoot } from 'react-dom/client'

import { App } from './app.tsx'
import { prepareOffline } from './prepare-offline.ts'
import './styles.css'

const container = document.getElementById('root')
if (!container) throw new Error('Não foi possível iniciar o aplicativo.')

const clinicalBase = import.meta.env.VITE_CLINICAL_API_URL?.replace(/\/+$/, '') ?? ''
createRoot(container).render(
  <App
    databaseName="medical-field"
    prepareOffline={import.meta.env.PROD ? prepareOffline : undefined}
    syncEndpoint={`${clinicalBase}/sync/operations`}
    catalogEndpoint={`${clinicalBase}/medicamentos`}
  />,
)
