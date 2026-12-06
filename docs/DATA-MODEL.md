# Modelo de dados

Este é o desenho de referência para as primeiras migrações. O fluxo central é **pessoa → prontuário → atendimento**. O PostgreSQL consolida os registros que o servidor confirmou. A PWA mantém no IndexedDB os registros autorizados para o dispositivo e as alterações ainda pendentes.

## Sumário

- [Relações clínicas](#relações-clínicas)
- [PostgreSQL](#postgresql)
- [IndexedDB do cliente de campo](#indexeddb-do-cliente-de-campo)
- [Contrato entre os bancos](#contrato-entre-os-bancos)
- [Validação da primeira entrega](#validação-da-primeira-entrega)

## Relações clínicas

```mermaid
erDiagram
    PEOPLE ||--o| MEDICAL_RECORDS : possui
    MEDICAL_RECORDS ||--o{ ENCOUNTERS : agrega
    ENCOUNTERS ||--o{ ASSESSMENTS : recebe
    ENCOUNTERS ||--o{ TRIAGE_ASSESSMENTS : recebe
    ENCOUNTERS ||--o{ MEDICATION_ADMINISTRATIONS : registra
    MEDICATIONS ||--o{ MEDICATION_ADMINISTRATIONS : identifica
```

Cada pessoa tem até um prontuário, que pode reunir vários atendimentos. A ocorrência pode começar e terminar com identificação pendente. O cadastro pode guardar um nome declarado. Um profissional autorizado pode preencher nome completo, data de nascimento e CPF, RG ou passaporte depois do atendimento. A identificação é atualizada no mesmo UUID e a alteração registra a autoria.

## PostgreSQL

Uma instância na VM hospeda os schemas `identity`, `clinical` e `documents`. Cada serviço tem seu usuário de banco e migrações. Chaves estrangeiras ficam dentro do schema que possui os dados. Identificadores de outros serviços são referências por contrato HTTP.

Use UUID para IDs de domínio, `date` para data civil e `timestamptz` para instantes. Versões de servidor começam em 1 e crescem por recurso. Use decimais e códigos de unidade para quantidades medidas. A identidade do autor vem da sessão autenticada, com o contexto do dispositivo validado quando aplicável.

### Identidade

```mermaid
erDiagram
    PROFESSIONALS ||--o{ PROFESSIONAL_REGISTRATIONS : possui
    PROFESSIONALS ||--o| CREDENTIALS : autentica
    PROFESSIONALS ||--o{ PROFESSIONAL_ROLES : recebe

    PROFESSIONALS {
        uuid id PK
        text display_name
        text status
    }
    PROFESSIONAL_REGISTRATIONS {
        uuid id PK
        uuid professional_id FK
        text kind
        text issuer
        text number_normalized
    }
    CREDENTIALS {
        uuid professional_id PK, FK
        text password_hash
    }
    PROFESSIONAL_ROLES {
        uuid professional_id PK, FK
        text role PK
    }
```

| Tabela | Campos principais | Chaves e regras |
| --- | --- | --- |
| `identity.professionals` | `id`, `display_name`, `status`, `created_at`, `updated_at` | PK `id`. Situação controla acesso. |
| `identity.professional_registrations` | `id`, `professional_id`, `kind`, `issuer`, `number_normalized` | FK profissional. Único por tipo, emissor e número. Tipos CRM, COREN e identificação de socorrista. |
| `identity.credentials` | `professional_id`, `password_hash`, `changed_at` | PK e FK para profissional. Armazena hash, com acesso restrito ao serviço de identidade. |
| `identity.professional_roles` | `professional_id`, `role` | PK composta. Papéis iniciais propostos para campo e consulta do portal. Permissão de exportar ou enviar ficha é verificada separadamente. |

### Dados clínicos

| Tabela | Campos principais | Chaves e regras |
| --- | --- | --- |
| `clinical.people` | `id`, `identification_status`, `full_name`, `birth_date`, `document_kind`, `document_number`, `version`, `created_at`, `updated_at` | PK `id`. Identificação pode ficar pendente. Para confirmá-la, preencher nome completo, data de nascimento e documento. Documento informado deve ser único por tipo e número normalizado. |
| `clinical.medical_records` | `id`, `person_id`, `version`, `created_at`, `updated_at` | PK `id`, FK `person_id` única. |
| `clinical.encounters` | `id`, `medical_record_id`, `professional_id`, `occurred_at`, `status`, `notes`, `version` | PK `id`. FK prontuário. Índice em `medical_record_id, occurred_at` para o portal. O autor é uma referência à identidade. |
| `clinical.assessments` | `id`, `encounter_id`, `observed_at`, `recorded_by`, pressão sistólica e diastólica, frequência cardíaca e respiratória, saturação, temperatura e três componentes do Glasgow | PK e FK atendimento. Índice por atendimento e instante. Preserva aferições sucessivas e permite campos ainda não aferidos. |
| `clinical.triage_assessments` | `id`, `encounter_id`, `protocol_code`, `classification_code`, `assessed_at`, `recorded_by` | PK e FK atendimento. Armazena o código Manchester ou START e a classificação informada pelo profissional. |
| `clinical.medications` | `id`, `code`, `name`, `presentation`, `active`, `updated_at` | PK `id`. A migração `003_medications.sql` cria a tabela. O código é único sem distinção entre maiúsculas e minúsculas. O arquivamento preserva o UUID e suas referências. |
| `clinical.medication_administrations` | `id`, `encounter_id`, `medication_id`, `medication_label`, `quantity`, `unit`, `route`, `administered_at`, `recorded_by` | FKs atendimento e medicamento. Quantidade positiva. Rótulo preservado conforme o registro, inclusive após alteração do catálogo. |

A migração `004_clinical_encounters.sql` acrescenta prontuários, atendimentos e registros clínicos. Cada tabela mantém as chaves estrangeiras de domínio. Os recibos podem referenciar qualquer recurso clínico. A migração preserva as pessoas, o catálogo e os recibos existentes.

### Sincronização e auditoria clínica

```mermaid
flowchart LR
    command["Operação autenticada"]
    receipt["sync_receipts<br/>resultado idempotente"]
    conflict["sync_conflicts<br/>conflito de versões"]
    record["Registro clínico<br/>e revisão"]
    audit["audit_events<br/>autoria e origem"]

    command --> receipt
    command -->|revisão compatível| record
    command -->|revisão divergente| conflict
    record --> audit
    conflict --> audit
```

| Tabela | Campos principais | Chaves e regras |
| --- | --- | --- |
| `clinical.sync_receipts` | `device_id`, `operation_id`, `professional_id`, `request_hash`, `outcome`, `resource_id`, `resulting_version`, `result`, `processed_at` | PK `device_id, operation_id`. Mesmo ID e conteúdo retornam o resultado registrado após verificar o escopo autenticado. |
| `clinical.sync_conflicts` | `device_id`, `operation_id`, `professional_id`, `resource_id`, `base_version`, `reason`, `occurred_at`, `received_at` | PK `device_id, operation_id`. A migração `002_identification_conflicts.sql` registra metadados de versão divergente ou de documento duplicado. |
| `clinical.audit_events` | `id`, `actor_id`, `device_id`, `client_event_id`, `action`, `resource_type`, `resource_id`, `operation_id`, `occurred_at`, `received_at` | PK `id`. Eventos offline idempotentes por dispositivo e ID local. Preserva ação, autoria e tempos do cliente e servidor. |

### Documentos e logs HTTP

O serviço de documentos consulta o atendimento confirmado pela API clínica, gera a ficha e registra o resultado de cada envio. Identidade, clínico e documentos registram requisições em seus próprios `http_access_logs`.

| Tabela | Campos principais | Chaves e regras |
| --- | --- | --- |
| `documents.deliveries` | `id`, `requested_by`, `idempotency_key`, `encounter_id`, destinatário, `status`, `requested_at`, `completed_at` | PK `id`; chave única por profissional. Estados `pending`, `accepted`, `failed` ou `unknown`; repetição da chave não duplica o envio. |
| `http_access_logs` em cada um dos três schemas | `id`, `request_id`, `occurred_at`, `client_ip`, `professional_id`, `method`, `route`, `status_code`, `duration_ms` | PK `id`. Profissional pode ser nulo em requisições sem identidade comprovada. Registra login e rotas protegidas. Use o modelo da rota e evite credenciais, payload clínico e destinatários no log HTTP. |

A migration `services/documents/migrations/001_documents.sql` cria `documents.deliveries` com estados `pending`, `accepted`, `failed` e `unknown`, além de `documents.http_access_logs`. A chave de idempotência é única junto ao profissional solicitante. Uma resposta SMTP ambígua ou falha ao gravar o resultado mantém `unknown` ou `pending`; repetir a mesma chave consulta o estado salvo sem enviar de novo. O destinatário é armazenado no registro de entrega para rastrear o resultado. Logs HTTP contêm somente metadados da requisição e usam o caminho da rota sem IDs ou dados clínicos.

## IndexedDB do cliente de campo

O banco local fica no cliente de campo, com escopo no perfil autorizado daquele dispositivo. Entidades com o mesmo significado usam o UUID do servidor. A PWA guarda os dados da ficha e recebe a lista completa de medicamentos para consulta offline.

```mermaid
flowchart TB
    ui["Interface de campo"]
    repo["Repositório local"]
    sync["Coordenador de sincronização"]
    api["API clínica"]

    subgraph idb["IndexedDB"]
        patient["people e medicalRecords"]
        encounter["encounters, assessments,<br/>triageAssessments e medicationAdministrations"]
        catalogs["medications"]
        queue["outbox e offlineAuditOutbox"]
        conflicts["syncState e syncConflicts"]
        patient -.->|IDs de referência| encounter
    end

    ui --> repo
    repo -->|salva e consulta| patient
    repo -->|salva e consulta| encounter
    repo -->|consulta offline| catalogs
    repo -->|mesma transação da alteração| queue
    sync -->|lê operações pendentes| queue
    sync -->|registra resultado e conflito| conflicts
    sync <-->|envia operações e recebe o catálogo| api
```

As referências no IndexedDB são verificadas pelo repositório local.

| Object store | Chave | Conteúdo e índices previstos |
| --- | --- | --- |
| `people` | `id` | Identificação mínima, situação, versão confirmada e estado local. |
| `medicalRecords` | `id` | Prontuários acessíveis localmente. Índice único por `personId`. |
| `encounters` | `id` | Atendimento e versão confirmada. Índice por `medicalRecordId` e data. |
| `assessments`, `triageAssessments`, `medicationAdministrations` | `id` | Controles da ficha. Índice por `encounterId` e instante do registro. |
| `medications` | `id` | Catálogo recebido para consulta offline. |
| `fieldProfile` | `active` | ID do profissional, nome de exibição, UUID da ativação local e estado de remoção pendente. |
| `outbox` | `operationId` | Tipo, recurso, ação, payload, ID do profissional local (nulo para operações antigas sem vínculo), revisão confirmada de base ou operação anterior, dependências, posição local, criado em, tentativas e estado. Índices por estado e ordem e por recurso. |
| `syncConflicts` | `operationId` | Versões de base e confirmada, referência de conflito e estado pendente da edição local. |
| `offlineAuditOutbox` | `clientEventId` | Ação, recurso, instante de ocorrência, vínculo local com o autor e estado de envio. |
| `syncState` | `key` | Identidade do dispositivo, perfil de sincronização e última atualização do catálogo. |

O repositório valida referências entre stores e controla a versão do schema. A transação de alteração cobre o registro, a outbox e os eventos locais associados. A atualização do cliente preserva as pendências de versões anteriores do banco.

O `localStorage` mantém o UUID estável do dispositivo e, durante um logout pendente, uma marca de revogação por ativação. A versão 4 do IndexedDB acrescenta `fieldProfile` e preserva os registros e a fila. Senha e JWT permanecem em memória. O perfil ativo permite retomar a leitura e a gravação dos próprios cadastros e registros clínicos após reabrir sem rede. A mesma transação verifica a ativação do perfil, grava o registro e vincula a operação ao ID do profissional. Operações legadas sem autoria ficam preservadas e bloqueadas. Cadastros, prontuários, atendimentos e registros clínicos antigos confirmados sem autoria local ficam disponíveis em modo somente leitura para o perfil ativo. A sincronização exige autenticação do mesmo profissional, verifica a ativação antes de cada envio e volta a verificá-la na transação que confirma o recibo. Encerrar a sessão invalida a ativação antes de removê-la e bloqueia o trabalho clínico. Se a remoção falhar, uma reabertura mantém o bloqueio e oferece nova tentativa. As outras abas também conferem a ativação ao recuperar o foco. As pendências permanecem para o próximo login do profissional responsável.

A versão 2 do IndexedDB adiciona o índice `resourceId` à `outbox` e preserva as pessoas e as operações da versão 1. A edição pendente pode referenciar `previousOperationId`. Ao gravar um recibo, a PWA usa a versão confirmada para preencher a base da próxima edição, na mesma transação que retira a operação anterior da fila.

A versão 3 acrescenta as stores de prontuários, atendimentos, registros clínicos e medicamentos. Preserva as pessoas e a fila da versão 2. Uma criação filha mantém `prerequisiteOperationId` local enquanto a criação pai estiver na fila. O recibo pai confirma o registro e retira sua operação da fila na mesma transação, liberando o próximo envio. O catálogo é substituído em uma única transação após resposta válida da API.

## Contrato entre os bancos

1. **Escrita local.** Gerar os UUIDs no dispositivo. Após a confirmação da transação local, a interface informa o salvamento e indica o envio pendente.
2. **Envio ordenado.** Criar pessoa, prontuário e atendimento na ordem das dependências. Uma edição offline que ainda depende da operação anterior referencia o identificador dela. Após o recibo, o cliente grava a revisão resultante como base e libera o próximo envio.
3. **Idempotência.** O servidor vincula a operação ao dispositivo e ao profissional autorizados. Em uma transação, grava o efeito, o evento de auditoria e o recibo. Um reenvio com a mesma chave e mesmo conteúdo devolve o resultado anterior. Reusar a chave com conteúdo diferente é erro.
4. **Conflito.** Uma edição com versão divergente mantém o registro confirmado no servidor. A API registra a divergência e a autoria. A PWA mantém a alteração pendente e as operações que dependem dela.
5. **Recebimento.** A PWA substitui o catálogo local pela lista completa autorizada de medicamentos. Assim, o item inserido diretamente no banco aparece após a próxima sincronização.
6. **Ficha.** A geração e o envio usam o atendimento confirmado na API clínica.

## Validação da primeira entrega

- Autenticar com rede antes de simular o modo offline. Após reabrir a PWA, conferir os registros e as operações persistidas. Se o envio exigir nova autenticação, manter as pendências.
- Se a identificação informada já pertencer a outra pessoa, preservar o cadastro provisório e indicar a divergência. A ficha pode ser confirmada com identificação pendente. O tratamento de vínculo entre cadastros pode ser acrescentado após a primeira entrega.
- Usar dados sintéticos e verificar a autoria, o reenvio idempotente, o conflito de versão e a atualização do catálogo conforme o roteiro.

Referências para [schemas e privilégios do PostgreSQL](https://www.postgresql.org/docs/current/ddl-schemas.html), [restrições do PostgreSQL](https://www.postgresql.org/docs/current/ddl-constraints.html) e [IndexedDB](https://w3c.github.io/IndexedDB/).
