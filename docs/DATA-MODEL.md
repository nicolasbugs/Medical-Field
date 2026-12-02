# Modelo de dados

Este é o desenho de referência para as primeiras migrações. O fluxo central é **pessoa → prontuário → atendimento**. O PostgreSQL consolida os registros que o servidor confirmou. A PWA mantém no IndexedDB os registros autorizados para o dispositivo e as alterações ainda pendentes.

## Sumário

- [Relações clínicas](#relações-clínicas)
- [PostgreSQL](#postgresql)
- [IndexedDB do cliente de campo](#indexeddb-do-cliente-de-campo)
- [Contrato entre os bancos](#contrato-entre-os-bancos)
- [Decisões para revisar](#decisões-para-revisar)

## Relações clínicas

```mermaid
erDiagram
    PEOPLE ||--o| MEDICAL_RECORDS : possui
    MEDICAL_RECORDS ||--o{ ENCOUNTERS : agrega
    ENCOUNTERS ||--o{ ASSESSMENTS : recebe
    ENCOUNTERS ||--o{ TRIAGE_ASSESSMENTS : recebe
    ENCOUNTERS ||--o{ MEDICATION_ADMINISTRATIONS : registra
    MEDICATIONS ||--o{ MEDICATION_ADMINISTRATIONS : identifica
    ENCOUNTERS ||--o{ ENCOUNTER_REVISIONS : gera
```

Uma pessoa pode ser cadastrada antes de ter prontuário. A proposta é limitar a um prontuário por pessoa e aceitar vários atendimentos. Uma ocorrência pode começar com pessoa não identificada. A identificação pode ser completada após o atendimento sem trocar o UUID.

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
| `clinical.people` | `id`, `identification_status`, `full_name`, `birth_date`, `version`, `created_at`, `updated_at` | PK `id`. Nome e nascimento opcionais para registro provisório. Nome e nascimento não são chaves de identidade. |
| `clinical.medical_records` | `id`, `person_id`, `version`, `created_at`, `updated_at` | PK `id`, FK `person_id` única. |
| `clinical.encounters` | `id`, `medical_record_id`, `professional_id`, `occurred_at`, `status`, `notes`, `version` | PK `id`. FK prontuário. Índice em `medical_record_id, occurred_at` para o portal. O autor é uma referência à identidade. |
| `clinical.assessments` | `id`, `encounter_id`, `observed_at`, `recorded_by`, pressão sistólica e diastólica, frequência cardíaca e respiratória, saturação, temperatura e três componentes do Glasgow | PK e FK atendimento. Índice por atendimento e instante. Preserva aferições sucessivas e permite campos ainda não aferidos. |
| `clinical.triage_assessments` | `id`, `encounter_id`, `protocol_id`, `protocol_version`, `classification_code`, `assessed_at`, `recorded_by` | PK e FK atendimento. FK para a versão de protocolo. Preserva reclassificações. |
| `clinical.medications` | `id`, `code`, `name`, `presentation`, `active`, `updated_at` | PK `id`. Código único. Desativação preserva referências antigas. |
| `clinical.medication_administrations` | `id`, `encounter_id`, `medication_id`, `medication_label`, `quantity`, `unit`, `route`, `administered_at`, `recorded_by` | FKs atendimento e medicamento. Quantidade positiva. Rótulo preservado conforme o registro, inclusive após alteração do catálogo. |
| `clinical.reference_protocols` | `id`, `version`, `protocol_code`, `content`, `published_at` | PK `id, version`. Versões publicadas imutáveis para catálogos e orientações de apoio autorizadas. |
| `clinical.encounter_revisions` | `encounter_id`, `version`, `snapshot`, `created_at` | PK `encounter_id, version`. Snapshot imutável da ficha exportável. Atualizar uma parte da ficha gera uma revisão coerente do atendimento. |

### Sincronização e auditoria clínica

```mermaid
flowchart LR
    command["Operação autenticada"]
    receipt["sync_receipts<br/>resultado idempotente"]
    conflict["sync_conflicts<br/>conflito de versões"]
    record["Registro clínico<br/>e revisão"]
    audit["audit_events<br/>autoria e origem"]
    feedState["sync_feed_state<br/>posição transacional"]
    feed["sync_changes<br/>feed para o cliente"]

    command --> receipt
    command -->|revisão compatível| record
    command -->|revisão divergente| conflict
    record --> audit
    conflict --> audit
    record --> feed
    feedState --> feed
```

| Tabela | Campos principais | Chaves e regras |
| --- | --- | --- |
| `clinical.sync_receipts` | `device_id`, `operation_id`, `professional_id`, `request_hash`, `outcome`, `resource_id`, `resulting_version`, `result`, `processed_at` | PK `device_id, operation_id`. Mesmo ID e conteúdo retornam o resultado registrado após verificar o escopo autenticado. |
| `clinical.sync_changes` | `position`, `entity_type`, `entity_id`, `version`, `change_type`, projeção da versão, `committed_at` | PK `position`. Guarda a projeção de cada mudança para sincronizar e comparar versões sob o mesmo controle de acesso dos dados de origem. |
| `clinical.sync_feed_state` | `id`, `last_position` | Uma linha para o feed inicial. A atualização transacional serializa as publicações e evita que um cursor salte uma transação ainda aberta. |
| `clinical.sync_conflicts` | `id`, `device_id`, `operation_id`, `entity_type`, `entity_id`, `base_version`, `current_version`, propostas local e central, autor, estado e resolução | PK `id`. Único por dispositivo e operação. Conteúdo clínico com as mesmas restrições de acesso do prontuário. |
| `clinical.audit_events` | `id`, `actor_id`, `device_id`, `client_event_id`, `action`, `resource_type`, `resource_id`, `operation_id`, `occurred_at`, `received_at` | PK `id). Eventos offline idempotentes por dispositivo e ID local. Preserva ação, autoria e tempos do cliente e servidor. |

### Documentos e logs HTTP

```mermaid
flowchart LR
    revision["API clínica<br/>revisão autorizada do atendimento"]
    facade["Serviço de documentos<br/>gerar, baixar ou enviar PDF"]
    delivery["documents.deliveries<br/>revisão, destinatário e resultado"]
    events["documents.document_events<br/>histórico de geração, download e envio"]

    revision -->|contrato HTTP| facade
    facade -->|envio| delivery
    facade -->|download ou geração| events
    delivery -->|evento de envio| events
```

Identidade, clínico e documentos registram requisições em seus próprios `http_access_logs`.

| Tabela | Campos principais | Chaves e regras |
| --- | --- | --- |
| `documents.deliveries` | `id`, `requested_by`, `encounter_id`, `encounter_version`, destinatário, `idempotency_key`, `status`, `requested_at`, `completed_at` | PK `id`. Chave de idempotência única por solicitante. A revisão é obtida da API clínica. Estados registram pendência, sucesso, falha e resultado de entrega desconhecido. |
| `documents.document_events` | `id`, `actor_id`, `encounter_id`, `encounter_version`, `delivery_id`, `action`, `outcome`, `occurred_at` | PK `id`. Rastreia geração, download e envio. `delivery_id` é opcional para download. |
| `http_access_logs` em cada um dos três schemas | `id`, `request_id`, `occurred_at`, `client_ip`, `professional_id`, `method`, `route`, `status_code`, `duration_ms` | PK `id`. Profissional pode ser nulo em requisições sem identidade comprovada. Registra login e rotas protegidas. Use o modelo da rota e evite credenciais, payload clínico e destinatários no log HTTP. |

## IndexedDB do cliente de campo

O banco local fica no cliente de campo, com escopo no perfil autorizado daquele dispositivo. Entidades com o mesmo significado usam o UUID do servidor. Uma leitura do servidor atualiza a versão confirmada e preserva o rascunho local que ainda tem operação pendente.

```mermaid
flowchart TB
    ui["Interface de campo"]
    repo["Repositório local"]
    sync["Coordenador de sincronização"]
    api["API clínica"]

    subgraph idb["IndexedDB"]
        patient["people e medicalRecords"]
        encounter["encounters, assessments,<br/>triageAssessments e medicationAdministrations"]
        catalogs["medications e referenceProtocols"]
        queue["outbox e offlineAuditOutbox"]
        cursor["syncState e syncConflicts"]
        patient -.->|IDs de referência| encounter
    end

    ui --> repo
    repo -->|salva e consulta| patient
    repo -->|salva e consulta| encounter
    repo -->|consulta offline| catalogs
    repo -->|mesma transação da alteração| queue
    sync -->|lê operações pendentes| queue
    sync -->|grava cursor e conflitos| cursor
    sync <-->|envia operações e recebe mudanças| api
```

As referências no IndexedDB são verificadas pelo repositório local.

| Object store | Chave | Conteúdo e índices previstos |
| --- | --- | --- |
| `people` | `id` | Identificação mínima, situação, versão confirmada e estado local. |
| `medicalRecords` | `id` | Prontuários acessíveis localmente. Índice único por `personId`. |
| `encounters` | `id` | Atendimento e versão confirmada. Índice por `medicalRecordId` e data. |
| `assessments`, `triageAssessments`, `medicationAdministrations` | `id` | Controles da ficha. Índice por `encounterId` e instante do registro. |
| `medications`, `referenceProtocols` | `id` e `[id, version]`, respectivamente | Catálogos recebidos para consulta offline. Preserva versões de protocolo utilizadas pela ficha. |
| `outbox` | `operationId` | Tipo, recurso, ação, payload, revisão confirmada de base ou operação anterior, dependências, posição local, criado em, tentativas e estado. Índices por estado e ordem e por recurso. |
| `syncConflicts` | `operationId` | Versões local e remota autorizadas, referência de conflito e estado de revisão. |
| `offlineAuditOutbox` | `clientEventId` | Ação, recurso, instante de ocorrência, vínculo local com o autor e estado de envio. |
| `syncState` | `key` | Identidade do dispositivo, perfil de sincronização, cursor do feed e última atualização dos catálogos. |

O repositório valida referências entre stores e controla a versão do schema. A transação de alteração cobre o registro, a outbox e os eventos locais associados. A atualização do cliente preserva as pendências de versões anteriores do banco.

## Contrato entre os bancos

1. **Escrita local.** Gerar os UUIDs no dispositivo. Após a confirmação da transação local, a interface informa o salvamento e indica o envio pendente.
2. **Envio ordenado.** Criar pessoa, prontuário e atendimento na ordem das dependências. Uma segunda edição offline do mesmo registro referencia a operação anterior. O servidor usa sua revisão resultante como base após confirmar a operação anterior.
3. **Idempotência.** O servidor vincula a operação ao dispositivo e ao profissional autorizados. Em uma transação, grava o efeito, o evento de auditoria, a mudança do feed e o recibo. Um reenvio com a mesma chave e mesmo conteúdo devolve o resultado anterior. Reusar a chave com conteúdo diferente é erro.
4. **Conflito.** Uma edição com revisão divergente preserva as versões e a autoria para revisão. As operações dependentes aguardam. Uma resolução é uma nova operação auditável com nova chave.
5. **Recebimento.** O cliente aplica uma página autorizada e grava seu cursor na mesma transação. Alteração remota concorrente preserva o trabalho pendente. Os catálogos de apoio podem ser atualizados por snapshot próprio, permitindo que o medicamento inserido via banco apareça na próxima leitura do cliente.
6. **Ficha.** A geração e o envio usam uma revisão confirmada. Uma falha ambígua no SMTP recebe estado de resultado desconhecido para evitar reenvio automático sem verificação.

## Decisões para revisar

- Validar com a equipe um prontuário único por pessoa, cadastro sem identificação e regras de correção ou arquivamento. Duplicatas de identidade exigem revisão explícita.
- Fechar escopo da sessão offline, provisionamento e vínculo do dispositivo, duração dos dados locais, revogação, proteção em dispositivo compartilhado e retenção dos logs.
- Confirmar campos mínimos, unidades, códigos de triagem, critérios de finalização e quem pode revisar conflitos ou compartilhar uma ficha. A demonstração usa dados sintéticos.

Referências para [schemas e privilégios do PostgreSQL](https://www.postgresql.org/docs/current/ddl-schemas.html), [restrições do PostgreSQL](https://www.postgresql.org/docs/current/ddl-constraints.html) e [IndexedDB](https://w3c.github.io/IndexedDB/).
