# Serviço de documentos

API FastAPI que consulta registros confirmados pela API clínica, gera a ficha com ReportLab e envia a mesma saída para o capturador SMTP local. Endpoints protegidos:

- `GET /atendimentos`: lista os atendimentos persistidos pela API clínica.
- `GET /atendimentos/{id}/ficha.pdf`: devolve a ficha do atendimento consultado pela API clínica.
- `POST /atendimentos/{id}/envios`: exige `recipient`, `confirmRecipient: true` e `Idempotency-Key` UUID; registra `pending`, tenta o SMTP local e grava `accepted` ou `unknown`.

A chave é única por profissional. Repetir a mesma chave e o mesmo atendimento/destinatário devolve o estado registrado sem enviar novamente; usar a mesma chave com outro conteúdo responde `409`. O portal guarda em `sessionStorage` a chave e os campos da intenção pendente (UUID do atendimento e endereço digitado), restaura o envio depois de recarregar e bloqueia a edição enquanto o estado estiver `pending` ou `unknown`. Ao chegar a um estado terminal, remove os dados salvos. `pending` ou `unknown` exige conferir a caixa Mailpit e reconciliar o registro antes de iniciar uma nova tentativa com outra chave.

O serviço repassa o token Bearer à API clínica. Configure os escopos `clinical:read` e `documents:read`; envio também requer `documents:send`. O portal recebe uma sessão de identidade já autenticada, mantém o token apenas em memória e não implementa autenticação própria.

## Execução local

Instale o projeto e os extras de teste em um ambiente Python 3.12–3.14. Defina `DOCUMENTS_JWT_SECRET` (mínimo de 32 bytes), `DOCUMENTS_JWT_ISSUER`, `DOCUMENTS_JWT_AUDIENCE`, `DOCUMENTS_DATABASE_URL`, `CLINICAL_API_URL`, `DOCUMENTS_PORTAL_ORIGIN` e `DOCUMENTS_SMTP_HOST=localhost`/`DOCUMENTS_SMTP_PORT=1025`. O serviço recusa SMTP fora de loopback ou do host de serviço `mailpit` e fixa a porta do capturador em `1025`.

Aplique `migrations/001_documents.sql` no banco de desenvolvimento e inicie com:

```sh
uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8082
python -m pytest
```

Use dados sintéticos. Logs HTTP guardam apenas rota, ator, endereço IP, método, status e duração. A tabela de entregas guarda o destinatário para registro do resultado, não em logs.
