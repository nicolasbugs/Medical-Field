import { createRoot } from 'react-dom/client'

import { App } from './app.tsx'
import { prepareOffline } from './prepare-offline.ts'
import './styles.css'

const container = document.getElementById('root')
if (!container) throw new Error('Não foi possível iniciar o aplicativo.')

createRoot(container).render(
  <App databaseName="medical-field" prepareOffline={import.meta.env.PROD ? prepareOffline : undefined} />,
)
