# Documentação de software

## Sumário

- [Requisitos e casos de uso planejados](#requisitos-e-casos-de-uso-planejados)
- [Diagramas dos casos de uso e sequências](DIAGRAMS/PLANNED-USE-CASES.md)
- [Regras de negócio](#regras-de-negócio-propostas)
- [Modelo de dados](DATA-MODEL.md)
- [Contratos HTTP](#contratos-http-propostos)
- [Roteiro de verificação](#roteiro-de-verificação)
- [Critérios de apresentação](#critérios-de-apresentação)

## Requisitos e casos de uso planejados

| ID | Requisito | Atores e critério de aceite |
| --- | --- | --- |
| RF-01 | Autenticação | Profissional entra com credencial associada a CRM, COREN ou identificador de socorrista. Acesso sem credenciais válidas é recusado nas rotas protegidas. |
| RF-02 | Consulta administrativa | Profissional autorizado lista cadastros de apoio, prontuários e atendimentos no portal. |
| RF-03 | Ocorrência de campo | Socorrista cria pessoa e prontuário e registra atendimento, sinais vitais, Glasgow, triagem e medicamentos com ou sem rede. |
| RF-04 | Sincronização | Socorrista recebe cadastros de apoio e envia ocorrências. O portal só exibe resultados confirmados. Repetir o envio preserva um único registro. |
| RF-05 | PDF | Profissional autorizado baixa a ficha correspondente ao atendimento. |
| RF-06 | Envio da ficha | Profissional autorizado confirma um destinatário e verifica o PDF em anexo no ambiente de e-mail de testes. |
| RF-07 | Simulador de rede | Socorrista alterna online e offline. A interface indica o estado e as operações ainda pendentes. |
| RNF-01 | Arquitetura e implantação | Três microsserviços em linguagens distintas, banco central e banco embarcado. A solução deve ser demonstrável na VM da Univates. |
| RNF-02 | Auditoria HTTP | Toda API registra data e hora, IP, profissional quando identificado, método, rota, código HTTP e duração em ms. |
| RNF-03 | Contrato HTTP | Rotas e exemplos verificáveis em Postman, Insomnia ou cliente equivalente. |

O [catálogo planejado](DIAGRAMS/PLANNED-USE-CASES.md) detalha ator, precondições, fluxo principal e exceções para os sete requisitos funcionais, com [sequências Mermaid](DIAGRAMS/SEQUENCE.md). O enunciado de Arquiteturas de Software 2026/B orienta o escopo e o roteiro de apresentação.

```mermaid
flowchart LR
    responder(("Socorrista"))
    operator(("Operador do portal"))
    recipient(("Paciente ou familiar"))
    subgraph system["Medical-Field"]
        login(["UC-01 · Autenticar profissional"])
        consult(["UC-02 · Consultar registros"])
        register(["UC-03 · Registrar ocorrência"])
        sync(["UC-04 · Sincronizar dados"])
        download(["UC-05 · Baixar ficha em PDF"])
        send(["UC-06 · Enviar ficha por e-mail"])
        simulate(["UC-07 · Simular conectividade"])
    end
    responder --- login
    responder --- register
    responder --- sync
    responder --- simulate
    operator --- login
    operator --- consult
    operator --- download
    operator --- send
    send --- recipient
```

## Regras de negócio propostas

- Cada atendimento pertence a um prontuário, que referencia uma pessoa. IDs locais permanecem estáveis na sincronização.
- A ficha pode ser iniciada e finalizada com identificação pendente. Um profissional autorizado pode completar o cadastro pelo tablet ou pelo portal, registrando nome completo, data de nascimento e CPF, RG ou passaporte. O nome declarado pode ser registrado enquanto a identificação está pendente. A atualização preserva o vínculo da ficha e registra a autoria.
- O registro de uma medicação administrada inclui medicamento, quantidade, unidade, via, instante e profissional responsável. A ficha registra Manchester ou START conforme o protocolo usado e recebe a classificação informada pelo profissional.
- Um cadastro de apoio recebido do servidor mantém sua identidade. Uma mudança de catálogo preserva o histórico dos atendimentos já registrados.
- A versão de um registro e o identificador da operação permitem distinguir um reenvio de uma edição concorrente. Em caso de conflito, o servidor conserva a versão confirmada e registra a divergência. O cliente mantém a edição pendente.
- A ficha só pode ser exportada e enviada por profissional autorizado. A auditoria distingue solicitação, resultado e envio, sem expor a ficha nos logs HTTP.

## Modelo de dados

O [modelo de dados central e local](DATA-MODEL.md) define as relações clínicas, as tabelas e chaves do PostgreSQL, os stores do IndexedDB e o contrato de sincronização.

## Contratos HTTP propostos

Os caminhos são propostas a validar com o primeiro fluxo. O login recebe credenciais do profissional. As demais rotas exigem token e autorização sobre a operação e o recurso.

| Serviço | Método e rota | Resultado |
| --- | --- | --- |
| Identidade | `POST /auth/login` | Recebe `kind` (`crm`, `coren` ou `rescuer`), `issuer`, `number`, `password` e `deviceId` opcional; responde `{ accessToken, expiresIn, displayName, professionalId }`. Requer profissional ativo provisionado. Sem `deviceId`, emite escopos do portal; com `deviceId`, emite escopos de campo. |
| Clínico | `GET /medicamentos` | Lista medicamentos ativos do catálogo de apoio |
| Clínico | `POST /medicamentos` | Cria um medicamento no catálogo |
| Clínico | `GET /medicamentos/{id}` | Consulta um medicamento por UUID |
| Clínico | `PUT /medicamentos/{id}` | Atualiza os dados de um medicamento ativo |
| Clínico | `DELETE /medicamentos/{id}` | Arquiva o medicamento e preserva seu UUID |
| Clínico | `GET /prontuarios`, `GET /prontuarios/{id}`, `GET /prontuarios/{id}/atendimentos` | Consultas autorizadas no portal |
| Clínico | `PATCH /pessoas/{id}/identificacao` | Completa a identificação pelo portal com controle de versão |
| Clínico | `POST /sync/operations` | Resultado por operação, com confirmação, conflito ou rejeição |
| Clínico | `POST /audit/offline-events` | Recebimento idempotente de eventos locais |
| Clínico | `GET /atendimentos`, `GET /atendimentos/{id}` | Consulta de atendimentos confirmados e seus registros clínicos; exige `clinical:read` ou `clinical:sync` |
| Documentos | `GET /atendimentos` | Lista atendimentos consultados pela API clínica; exige `documents:read` e `clinical:read` |
| Documentos | `GET /atendimentos/{id}/ficha.pdf` | Ficha do atendimento confirmado com conteúdo `application/pdf`; exige `documents:read` e `clinical:read` |
| Documentos | `POST /atendimentos/{id}/envios` | Exige `Idempotency-Key` UUID, destinatário e `confirmRecipient: true`; anexa o PDF e registra `pending`, `accepted`, `failed` ou `unknown`; exige `documents:send` e `clinical:read` |

A API de documentos repassa o token Bearer à API clínica. Portal e PWA autenticam com `POST /auth/login` e mantêm o token somente em memória. Para envio, o portal mantém a chave UUID, o UUID do atendimento e o destinatário em `sessionStorage` enquanto o resultado estiver `pending` ou `unknown`, restaura a intenção após recarregar e bloqueia a alteração dos campos para preservar o payload da repetição. Limpa os dados quando recebe estado terminal. A chave é única por profissional; mesma chave com atendimento e destinatário iguais devolve o estado persistido sem nova tentativa SMTP, e conteúdo divergente responde `409 idempotency_key_conflict`. Um estado `pending` ou `unknown` requer conferência da caixa capturadora e reconciliação antes de iniciar outra tentativa com chave diferente. `documents.deliveries` guarda a chave, o destinatário e o resultado da tentativa. `documents.http_access_logs` registra rota e metadados, sem destinatário nem conteúdo da ficha. O SMTP do serviço aceita somente a porta local `1025` do capturador. Consulte [configuração de desenvolvimento](DOCKER.md#capturador-smtp-de-desenvolvimento).

O serviço de identidade valida o registro normalizado, a senha scrypt e a situação ativa do profissional. Papéis `field` emitem `clinical:read clinical:sync` e papéis `portal` emitem `clinical:read documents:read documents:send`. Os JWTs são assinados com o mesmo segredo e issuer configurados nas APIs, levam ambas as audiências (`clinical-api`, `documents-api`) e expiram em oito horas. A PWA guarda no `localStorage` um UUID de dispositivo e, enquanto um logout está pendente, uma marca local de revogação por ativação. Senha e token ficam em memória. O perfil ativo no IndexedDB permite ao profissional retomar o próprio trabalho ao reabrir a PWA sem rede. Somente o profissional que registrou a operação pode enviá-la após autenticar novamente. Operações antigas sem autoria permanecem bloqueadas no tablet. Cadastros e fichas antigas confirmadas continuam disponíveis em modo somente leitura. Encerrar a sessão cancela requisições da aba atual, invalida o perfil local e impede novos envios e gravação de recibos pelas outras abas. Se a exclusão do perfil falhar, a tela permanece bloqueada e oferece nova tentativa, inclusive após reabrir o aplicativo. No portal, o encerramento cancela o recebimento em curso e as intenções pendentes ficam separadas por profissional. As contas são provisionadas administrativamente.

O contrato de sincronização atende à criação de pessoa, prontuário e atendimento e à edição da identificação pela PWA. Aceita também aferições, triagem declarada e administrações de medicamento vinculadas ao atendimento.

### Envio de cadastro provisório

Para enviar a criação de uma pessoa, a PWA faz `POST /sync/operations` com o token profissional no cabeçalho `Authorization: Bearer <token>`. O corpo contém uma operação. Os exemplos abaixo usam identificadores sintéticos.

```json
{
  "operationId": "fd4a4e17-16af-4ce3-b794-5674a84402a3",
  "resourceType": "person",
  "resourceId": "9a0e6abb-1f93-443f-badf-66ccc10db3bb",
  "action": "create",
  "payload": {
    "id": "9a0e6abb-1f93-443f-badf-66ccc10db3bb",
    "identificationStatus": "pending",
    "fullName": null
  },
  "baseVersion": null,
  "createdAt": "2026-12-03T15:00:00Z"
}
```

Um envio confirmado e um reenvio da mesma operação com o mesmo conteúdo e a mesma identidade retornam `200` com o mesmo recibo.

```json
{
  "operationId": "fd4a4e17-16af-4ce3-b794-5674a84402a3",
  "resourceId": "9a0e6abb-1f93-443f-badf-66ccc10db3bb",
  "status": "confirmed",
  "version": 1
}
```

Se a resposta se perder, a PWA mantém a operação na fila e repete o envio com o mesmo identificador. A API usa `401` para credencial ausente ou inválida, `403` para falta de autorização e `409` para reutilização incompatível do identificador ou conflito de cadastro.

### Envio de edição da identificação

A PWA usa o mesmo `POST /sync/operations` autenticado. Cada edição usa um novo `operationId`, mantém o UUID em `resourceId` e `payload.id` e envia `baseVersion` com a última versão confirmada para a pessoa. Uma edição criada antes do recibo de sua predecessora aguarda a confirmação e só então recebe a versão de base na própria fila.

```json
{
  "operationId": "2490f2d2-66ba-48a7-ae44-3ca472eed953",
  "resourceType": "person",
  "resourceId": "9a0e6abb-1f93-443f-badf-66ccc10db3bb",
  "action": "update-identification",
  "payload": {
    "id": "9a0e6abb-1f93-443f-badf-66ccc10db3bb",
    "identificationStatus": "identified",
    "fullName": "Pessoa Sintética",
    "birthDate": "2000-02-29",
    "documentKind": "rg",
    "documentNumber": "RGSINTETICO01"
  },
  "baseVersion": 1,
  "createdAt": "2026-12-03T15:05:00Z"
}
```

`birthDate` é uma data civil no formato `YYYY-MM-DD`. `documentKind` aceita `cpf`, `rg` e `passport`. Tipo e número são informados juntos. Cadastro com dados incompletos usa `pending`. A API responde com recibo `200` e incrementa a versão em uma unidade quando aceita a edição. Uma versão divergente retorna `409 version_conflict` e documento já vinculado a outra pessoa retorna `409 document_exists`. O servidor preserva o registro confirmado e anota a autoria e o motivo da divergência. O tablet preserva a edição local e as operações que dependem dela.

### Envio de prontuário, atendimento e registros clínicos

Cada criação usa o mesmo `POST /sync/operations` com `action: "create"`, `baseVersion: null`, `operationId` estável e um `resourceId` igual ao `payload.id`. Os instantes usam ISO 8601 com fuso explícito. A PWA envia em UTC. A API obtém o autor da sessão autenticada.

| `resourceType` | Campos do `payload`, além de `id` |
| --- | --- |
| `medical-record` | `personId`. Cada pessoa tem até um prontuário. |
| `encounter` | `medicalRecordId`, `occurredAt` e `notes` opcional. |
| `assessment` | `encounterId`, `observedAt` e pelo menos uma aferição. Campos `systolic`, `diastolic`, `heartRate`, `respiratoryRate`, `oxygenSaturation`, `temperature`, `glasgowEye`, `glasgowVerbal` e `glasgowMotor`. |
| `triage-assessment` | `encounterId`, `assessedAt`, `protocolCode` (`Manchester` ou `START`) e `classificationCode` informado pelo profissional. |
| `medication-administration` | `encounterId`, `medicationId`, `medicationLabel` do catálogo local, `quantity` positiva, `unit`, `route` e `administeredAt`. |

Quando informados, os componentes de Glasgow são inteiros. A entrada aceita ocular de 1 a 4, verbal de 1 a 5 e motor de 1 a 6. A temperatura aceita de 0 a 100 °C como limite de entrada. A classificação de triagem continua sendo informada pelo profissional.

Cada criação confirmada retorna seu recibo `200` com `version: 1`. Um reenvio da operação devolve o recibo original. O cliente aguarda o recibo da criação pai para enviar um filho. A API responde `409 clinical_dependency_missing` se o vínculo não existir e `409 clinical_entry_exists` quando a criação conflitar com um registro existente. O tablet mantém as pendências em falhas de rede, sessão ou conflito.

### Catálogo de medicamentos

As rotas exigem `Authorization: Bearer <token>` com o escopo `clinical:sync`. Para `POST`, `PUT` e `DELETE`, o token precisa incluir também `clinical:medications:write`. A API responde `403` quando falta um escopo exigido. `GET /medicamentos` devolve um array com os itens ativos em ordem de código. `GET /medicamentos/{id}` devolve também um item arquivado quando consultado diretamente.

A PWA atualiza o catálogo local ao sincronizar com credencial válida. A cópia no IndexedDB permite selecionar itens sem rede. As administrações guardam o rótulo apresentado ao profissional no momento do registro.

`POST` e `PUT` recebem `code` e `name` obrigatórios e `presentation` opcional. O serviço remove espaços das extremidades, guarda o código em maiúsculas e exige código único inclusive entre itens arquivados. `PUT` recebe os campos completos da edição. Quando a apresentação está vazia ou ausente, ela fica `null`.

```json
{
  "code": "CAT-DEMO-01",
  "name": "Item sintético de demonstração",
  "presentation": "Apresentação sintética"
}
```

`POST` responde `201` com o item e `Location`. `PUT` responde `200` com o item atualizado. O objeto retornado inclui `id`, `code`, `name`, `presentation`, `active` e `updatedAt` em UTC. `DELETE` responde `204` nas chamadas inicial e repetida para o mesmo item. O arquivamento retira o medicamento da lista ativa e mantém o registro acessível por ID. A API responde `400 invalid_medication` para entrada inválida, `404 medication_not_found` para UUID inexistente e `409` para código duplicado (`medication_code_exists`) ou tentativa de editar medicamento arquivado (`medication_archived`). A API grava a mutação e sua autoria na mesma transação.

## Roteiro de verificação

1. Autenticar no portal.
2. Listar os cadastros de apoio no portal.
3. Listar os prontuários no portal.
4. Listar os atendimentos no portal.
5. Autenticar na PWA com conexão.
6. Sincronizar a PWA para receber o catálogo de apoio.
7. Registrar um atendimento na PWA em modo online.
8. Localizar o atendimento registrado na lista do portal.
9. Inserir um medicamento sintético diretamente no banco central.
10. Listar novamente os atendimentos no portal.
11. Sincronizar a PWA e verificar que recebeu o medicamento.
12. Alternar o simulador para offline e registrar uma ocorrência, criando pessoa, prontuário e atendimento na PWA.
13. Listar prontuários e atendimentos no portal e verificar que a ocorrência ainda está ausente.
14. Voltar ao modo online e sincronizar a PWA.
15. Listar prontuários e atendimentos no portal e localizar a ocorrência sincronizada.
16. Gerar e baixar a ficha de atendimento em PDF.
17. Enviar o PDF por e-mail e conferir o anexo na caixa de testes.

Como verificações complementares, reabrir a PWA durante o passo 12, repetir o envio do passo 14 com o mesmo identificador, reproduzir uma edição com versão antiga e conferir as rotas e os logs em cada API. Demonstrar também a atualização da identificação com dados sintéticos.

Os diagramas dos fluxos exercitados serão inscritos no [catálogo de casos de uso](DIAGRAMS/USE-CASE.md).

## Critérios de apresentação

Cada item precisa de evidência executada. Registre o fluxo, o comando ou teste e o resultado observado.

- [ ] Apresentar a arquitetura em três camadas e demonstrar três APIs autônomas em TypeScript, Go e Python na VM da Univates.
- [ ] Apresentar os modelos de dados central e local e validar as rotas em um cliente HTTP com exemplos reais.
- [ ] Autenticar no portal e no cliente, verificar autorização das rotas e comprovar os campos obrigatórios do log HTTP em cada API.
- [ ] Consultar cadastros de apoio, prontuários e atendimentos no portal. Atualizar o catálogo de medicamentos e confirmar a mudança no cliente.
- [ ] Registrar atendimento online. Depois, simular rede offline, criar pessoa → prontuário → atendimento, reabrir o cliente e conferir que o registro ainda está ausente no portal.
- [ ] Restabelecer a rede, confirmar a ocorrência no portal e demonstrar reenvio idempotente e conflito rastreável.
- [ ] Baixar a ficha em PDF e verificar o recebimento do e-mail com o anexo.
- [ ] Demonstrar os [seis padrões de projeto](ARCHITECTURE.md#padrões-de-projeto) com caminhos de código e evidências executadas.
- [ ] Registrar cada fluxo entregue no [catálogo de casos de uso](DIAGRAMS/USE-CASE.md).

### Portal, PDF e entrega de teste

O portal mínimo em `apps/portal` consulta a API de documentos usando a sessão já autenticada, lista atendimentos confirmados, permite baixar PDF e enviar a ficha com destinatário digitado e confirmação explícita. O resultado `accepted` significa que o SMTP capturador aceitou a mensagem. Execute `npm ci`, `npm run test` e `npm run build` em `apps/portal`. No serviço Python, instale `.[test]`, configure as variáveis descritas em `services/documents/README.md` e rode `python -m pytest`. A migration `services/documents/migrations/001_documents.sql` cria entregas e logs HTTP. O Mailpit local é acessível na interface `http://127.0.0.1:8025`.
