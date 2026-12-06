# Ambiente de desenvolvimento

## Estado do repositório

A [PWA de campo](../apps/field/) já pode ser executada localmente para o cadastro provisório. O fluxo de documentos também foi exercitado localmente com PostgreSQL, API clínica, serviço de documentos, portal e Mailpit. A apresentação completa na VM da Univates ainda precisa ser executada.

## PWA no emulador Android

Use Node.js 24, npm, um emulador iniciado no Android Studio e o `adb` do SDK. No diretório `apps/field`, instale as dependências, gere o build e sirva-o em loopback:

```sh
npm ci
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

Em outro terminal, encaminhe a porta para o emulador:

```sh
adb devices
adb reverse tcp:4173 tcp:4173
```

Abra `http://127.0.0.1:4173/` no Chrome do emulador com conexão e aguarde a preparação do modo offline. Para testar, coloque o navegador em modo offline, salve um cadastro sintético e recarregue a tela. O cadastro deve aparecer em **Cadastros locais** com o envio pendente. Ao terminar, interrompa o servidor e remova o encaminhamento com `adb reverse --remove tcp:4173`. Se houver mais de um dispositivo, use `adb -s <serial>` nos comandos de encaminhamento.

## Ambiente previsto

- Um ambiente local com PostgreSQL, os três serviços HTTP e o portal. Um capturador SMTP local permite demonstrar o recebimento do PDF com dados sintéticos.
- Servir a PWA em uma origem própria por HTTPS na VM. O service worker controla a raiz dessa origem. No emulador local, usar `localhost`.
- Executar a solução na VM da Univates para a apresentação. O enunciado torna a VM obrigatória e deixa o uso de contêineres a critério da equipe. Verificar o acesso ao portal e à PWA no tablet Android por HTTPS e aplicar as mesmas migrações usadas no desenvolvimento.

Use configuração local para credenciais e mantenha no projeto apenas exemplos e dados de demonstração.

## PostgreSQL local para integração

Para reproduzir a integração com uma instância descartável PostgreSQL 16, execute na raiz do repositório usando PowerShell 7. O usuário, senha e banco abaixo são sintéticos e exclusivos para desenvolvimento local; não os reutilize fora desta demonstração.

```powershell
docker run --name medical-field-postgres-demo `
  -e POSTGRES_USER=medical_field_demo `
  -e POSTGRES_PASSWORD=medical_field_demo_only `
  -e POSTGRES_DB=medical_field_demo `
  -p 127.0.0.1:15432:5432 `
  -d postgres:16-alpine
```

Espere até 60 segundos para o banco ficar pronto e aplique as migrações em ordem. O comando para as migrações clínicas percorre `001` a `004`; em seguida, aplique a migração do serviço de documentos. Qualquer falha de readiness ou migração interrompe o procedimento:

```powershell
$deadline = [DateTimeOffset]::UtcNow.AddSeconds(60)
do {
  Start-Sleep -Seconds 1
  docker exec medical-field-postgres-demo pg_isready -U medical_field_demo -d medical_field_demo
  if ($LASTEXITCODE -eq 0) { break }
  if ([DateTimeOffset]::UtcNow -ge $deadline) { throw 'PostgreSQL não ficou pronto em 60 segundos.' }
} while ($true)

Get-ChildItem services/clinical/migrations/*.sql | Sort-Object Name | ForEach-Object {
  Get-Content -Raw -Encoding utf8 $_.FullName | docker exec -i -e PGPASSWORD=medical_field_demo_only medical-field-postgres-demo psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -U medical_field_demo -d medical_field_demo
  if ($LASTEXITCODE -ne 0) { throw "Falha na migração clínica $($_.Name)." }
}
Get-Content -Raw -Encoding utf8 services/documents/migrations/001_documents.sql | docker exec -i -e PGPASSWORD=medical_field_demo_only medical-field-postgres-demo psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -U medical_field_demo -d medical_field_demo
if ($LASTEXITCODE -ne 0) { throw 'Falha na migração de documentos.' }

Push-Location services/identity
npm ci
$env:IDENTITY_DATABASE_URL = 'postgresql://medical_field_demo:medical_field_demo_only@127.0.0.1:15432/medical_field_demo'
npm run migrate
Pop-Location
```

Os serviços locais podem acessar o banco em `127.0.0.1:15432` com o banco e usuário de demonstração acima. Ao encerrar a demonstração, remova o container descartável com `docker rm -f medical-field-postgres-demo`.

## Reproduzir a integração do UC-11

Este roteiro usa exclusivamente dados e credenciais sintéticos locais. Ele pressupõe PostgreSQL iniciado na seção anterior e Mailpit iniciado em [Capturador SMTP de desenvolvimento](#capturador-smtp-de-desenvolvimento), além de Go 1.25, Node.js 24 e Python 3.12–3.14. Abra quatro terminais PowerShell 7 na raiz para as APIs clínica, documentos, identidade e portal, e um quinto para chamadas HTTP. Use o mesmo segredo sintético e issuer nos três serviços; as audiências são `clinical-api` e `documents-api`.

No primeiro terminal, inicie a API clínica:

```powershell
$env:CLINICAL_ADDR = '127.0.0.1:8081'
$env:CLINICAL_DATABASE_URL = 'postgresql://medical_field_demo:medical_field_demo_only@127.0.0.1:15432/medical_field_demo'
$env:CLINICAL_JWT_SECRET = 'medical-field-local-demo-secret-32-bytes-minimum'
$env:CLINICAL_JWT_ISSUER = 'medical-field-demo-local'
$env:CLINICAL_JWT_AUDIENCE = 'clinical-api'
Push-Location services/clinical
go run ./cmd/api
```

No segundo terminal, crie o ambiente virtual em `%TEMP%` para não deixar `.venv` no repositório, instale e inicie a API de documentos. As configurações SMTP apontam apenas ao Mailpit local:

```powershell
Push-Location services/documents
python -m venv "$env:TEMP\medical-field-documents-venv"
& "$env:TEMP\medical-field-documents-venv\Scripts\Activate.ps1"
python -m pip install -e '.[test]'
$env:DOCUMENTS_JWT_SECRET = 'medical-field-local-demo-secret-32-bytes-minimum'
$env:DOCUMENTS_JWT_ISSUER = 'medical-field-demo-local'
$env:DOCUMENTS_JWT_AUDIENCE = 'documents-api'
$env:DOCUMENTS_DATABASE_URL = 'postgresql://medical_field_demo:medical_field_demo_only@127.0.0.1:15432/medical_field_demo'
$env:CLINICAL_API_URL = 'http://127.0.0.1:8081'
$env:DOCUMENTS_PORTAL_ORIGIN = 'http://127.0.0.1:5173'
$env:DOCUMENTS_SMTP_HOST = 'localhost'
$env:DOCUMENTS_SMTP_PORT = '1025'
uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8082
```

No terceiro terminal, configure o serviço de identidade e crie uma conta descartável para a demonstração:

```powershell
Push-Location services/identity
npm ci
$env:IDENTITY_ADDR = '127.0.0.1:8083'
$env:IDENTITY_DATABASE_URL = 'postgresql://medical_field_demo:medical_field_demo_only@127.0.0.1:15432/medical_field_demo'
$env:IDENTITY_JWT_SECRET = 'medical-field-local-demo-secret-32-bytes-minimum'
$env:IDENTITY_JWT_ISSUER = 'medical-field-demo-local'
$env:IDENTITY_JWT_AUDIENCES = 'clinical-api,documents-api'
$env:IDENTITY_SEED_DISPLAY_NAME = 'Profissional Sintético'
$env:IDENTITY_SEED_KIND = 'rescuer'
$env:IDENTITY_SEED_ISSUER = 'Univates'
$env:IDENTITY_SEED_NUMBER = 'DEMO-001'
$env:IDENTITY_SEED_PASSWORD = 'senha-sintetica-local'
$env:IDENTITY_SEED_ROLES = 'field,portal'
npm run seed:demo
Remove-Item Env:IDENTITY_SEED_DISPLAY_NAME, Env:IDENTITY_SEED_KIND, Env:IDENTITY_SEED_ISSUER, Env:IDENTITY_SEED_NUMBER, Env:IDENTITY_SEED_PASSWORD, Env:IDENTITY_SEED_ROLES
npm start
```

No quarto terminal, instale e inicie o portal:

```powershell
Push-Location apps/portal
npm ci
$env:VITE_DOCUMENTS_API_URL = 'http://127.0.0.1:8082'
npm run dev -- --host 127.0.0.1 --port 5173
```

No quinto terminal, obtenha o token pelo endpoint de login. O valor fica em memória e não deve ser copiado para logs ou arquivos:

```powershell
$deviceId = [guid]::NewGuid().ToString()
$login = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8083/auth/login' -ContentType 'application/json' `
  -Body (@{ kind = 'rescuer'; issuer = 'Univates'; number = 'DEMO-001'; password = 'senha-sintetica-local'; deviceId = $deviceId } | ConvertTo-Json -Compress)
$token = $login.accessToken
$clinicalApi = 'http://127.0.0.1:8081'
$documentsApi = 'http://127.0.0.1:8082'
$headers = @{ Authorization = "Bearer $token" }
```

Crie dados sintéticos novos. O bloco envia seis recursos por `POST /sync/operations` e cria o medicamento antes de registrar sua administração:

```powershell
$now = [DateTimeOffset]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
$personId = [guid]::NewGuid().ToString()
$recordId = [guid]::NewGuid().ToString()
$encounterId = [guid]::NewGuid().ToString()
$assessmentId = [guid]::NewGuid().ToString()
$triageId = [guid]::NewGuid().ToString()
$administrationId = [guid]::NewGuid().ToString()
$medication = Invoke-RestMethod -Method Post -Uri "$clinicalApi/medicamentos" -Headers $headers -ContentType 'application/json' `
  -Body (@{ code = "DEMO-$([guid]::NewGuid().ToString('N').Substring(0,8))"; name = 'Item sintético de demonstração'; presentation = 'Unidade sintética' } | ConvertTo-Json -Compress)
function Send-DemoOperation($resourceType, $resourceId, $payload) {
  $operation = @{
    operationId = [guid]::NewGuid().ToString(); resourceType = $resourceType; resourceId = $resourceId
    action = 'create'; payload = $payload; baseVersion = $null; createdAt = $now
  }
  Invoke-RestMethod -Method Post -Uri "$clinicalApi/sync/operations" -Headers $headers -ContentType 'application/json' `
    -Body ($operation | ConvertTo-Json -Depth 8 -Compress)
}
Send-DemoOperation 'person' $personId @{ id = $personId; identificationStatus = 'pending'; fullName = 'Pessoa Sintética Demonstração' }
Send-DemoOperation 'medical-record' $recordId @{ id = $recordId; personId = $personId }
Send-DemoOperation 'encounter' $encounterId @{ id = $encounterId; medicalRecordId = $recordId; occurredAt = $now; notes = 'Atendimento sintético de demonstração' }
Send-DemoOperation 'assessment' $assessmentId @{
  id = $assessmentId; encounterId = $encounterId; observedAt = $now; systolic = 120; diastolic = 80
  heartRate = 80; respiratoryRate = 16; oxygenSaturation = 98; temperature = 36.5
  glasgowEye = 4; glasgowVerbal = 5; glasgowMotor = 6
}
Send-DemoOperation 'triage-assessment' $triageId @{
  id = $triageId; encounterId = $encounterId; assessedAt = $now
  protocolCode = 'Manchester'; classificationCode = 'Verde'
}
Send-DemoOperation 'medication-administration' $administrationId @{
  id = $administrationId; encounterId = $encounterId; medicationId = $medication.id
  medicationLabel = $medication.name; quantity = 1; unit = 'unidade'; route = 'oral'; administeredAt = $now
}
```

Baixe o PDF pela API e abra `http://127.0.0.1:5173/` no navegador. Entre usando tipo `resgatista`, emissor `Univates`, registro `DEMO-001` e a senha sintética; não é necessário copiar o token. Consulte o atendimento, baixe a ficha e envie para `portal@example.com` após confirmar o endereço. No painel Network do navegador, anote o `Idempotency-Key` e o ID/estado da resposta `POST /envios`; o estado deve ser `accepted`. O token permanece somente na memória da página. Em seguida, repita pela API com a mesma chave e o mesmo corpo; o roteiro verifica que o replay mantém ID/estado, não aumenta a contagem de mensagens e persiste `accepted` no PostgreSQL:

```powershell
$pdfResponse = Invoke-WebRequest -Uri "$documentsApi/atendimentos/$encounterId/ficha.pdf" -Headers $headers -OutFile "$env:TEMP\ficha-$encounterId.pdf" -PassThru
if ($pdfResponse.StatusCode -ne 200 -or $pdfResponse.Headers['Content-Type'] -notlike 'application/pdf*' -or (Get-Item "$env:TEMP\ficha-$encounterId.pdf").Length -le 0) {
  throw 'A API não baixou um PDF válido.'
}
$idempotencyKey = 'COLE-A-CHAVE-UUID-CAPTURADA-NO-NAVEGADOR'
$portalDeliveryId = 'COLE-O-ID-DA-RESPOSTA-ORIGINAL'
$sendHeaders = @{ Authorization = "Bearer $token"; 'Idempotency-Key' = $idempotencyKey }
$sendBody = @{ recipient = 'portal@example.com'; confirmRecipient = $true } | ConvertTo-Json -Compress
$messagesBefore = (Invoke-RestMethod -Uri 'http://127.0.0.1:8025/api/v1/messages').messages_count
$replay = Invoke-RestMethod -Method Post -Uri "$documentsApi/atendimentos/$encounterId/envios" `
  -Headers $sendHeaders -ContentType 'application/json' -Body $sendBody
if ($replay.id -ne $portalDeliveryId -or $replay.status -ne 'accepted') { throw 'O replay não retornou o mesmo aceite.' }
$mail = Invoke-RestMethod -Uri 'http://127.0.0.1:8025/api/v1/messages'
if ($mail.messages_count -ne $messagesBefore) { throw 'O replay criou outra mensagem.' }
$message = $mail.messages | Where-Object { $_.Subject -eq "Ficha do atendimento $encounterId" } | Select-Object -First 1
$detail = Invoke-RestMethod -Uri "http://127.0.0.1:8025/api/v1/message/$($message.ID)"
$attachment = @($detail.Attachments)
if ($attachment.Count -ne 1 -or $attachment[0].ContentType -ne 'application/pdf' -or $attachment[0].Size -le 0) {
  throw 'O Mailpit não contém o PDF de demonstração esperado.'
}
$databaseStatus = docker exec medical-field-postgres-demo psql -U medical_field_demo -d medical_field_demo -Atc `
  "SELECT status FROM documents.deliveries WHERE id = '$($replay.id)'"
if ($LASTEXITCODE -ne 0 -or $databaseStatus.Trim() -ne 'accepted') { throw 'A entrega não está accepted no PostgreSQL.' }
$detail.Attachments | Select-Object FileName, ContentType, Size
```

A interface Mailpit permite inspecionar o conteúdo recebido; o PDF baixado pela API e o anexo podem ser extraídos e comparados com `pdftotext` ou `pypdf`.

Em uma execução isolada de validação, as migrations foram aplicadas, seis operações sintéticas foram confirmadas, a API listou um atendimento, o PDF retornou `200` e o envio/replay manteve a contagem total do Mailpit em 2 → 3 → 3 mensagens e o estado `accepted` no PostgreSQL. O anexo tinha 2972 bytes nessa execução; os bytes variam com os dados sintéticos. Essa reprodução isolada validou as APIs e não executou a interface; a navegação e o envio pelo portal precisam ser exercitados manualmente conforme descrito acima.

## Capturador SMTP de desenvolvimento

O serviço de documentos envia somente para um SMTP local. Inicie o Mailpit:

```sh
docker compose -f deploy/mailpit.compose.yml up -d
```

Configure `DOCUMENTS_SMTP_HOST=localhost` e `DOCUMENTS_SMTP_PORT=1025`. Abra `http://127.0.0.1:8025` para revisar mensagens e anexos sintéticos. As portas são vinculadas a loopback. Encerre com `docker compose -f deploy/mailpit.compose.yml down`. Sem Docker, a suíte Python valida o protocolo SMTP com um servidor capturador efêmero local; essa prova não substitui a inspeção da caixa Mailpit.
