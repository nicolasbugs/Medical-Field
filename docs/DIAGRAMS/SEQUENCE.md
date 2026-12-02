# Diagramas de sequência planejados

Cada sequência corresponde ao mesmo número no [catálogo de casos de uso planejados](PLANNED-USE-CASES.md). Os diagramas descrevem a interação prevista para a implementação.

| ID | Caso de uso |
| --- | --- |
| SEQ-01 | [UC-01 · Autenticar profissional](PLANNED-USE-CASES.md#uc-01--autenticar-profissional) |
| SEQ-02 | [UC-02 · Consultar registros no portal](PLANNED-USE-CASES.md#uc-02--consultar-registros-no-portal) |
| SEQ-03 | [UC-03 · Registrar ocorrência de campo](PLANNED-USE-CASES.md#uc-03--registrar-ocorrência-de-campo) |
| SEQ-04 | [UC-04 · Sincronizar dados de campo](PLANNED-USE-CASES.md#uc-04--sincronizar-dados-de-campo) |
| SEQ-05 | [UC-05 · Baixar ficha em PDF](PLANNED-USE-CASES.md#uc-05--baixar-ficha-em-pdf) |
| SEQ-06 | [UC-06 · Enviar ficha por e-mail](PLANNED-USE-CASES.md#uc-06--enviar-ficha-por-e-mail) |
| SEQ-07 | [UC-07 · Simular conectividade](PLANNED-USE-CASES.md#uc-07--simular-conectividade) |

## SEQ-01 · Autenticar profissional

```mermaid
sequenceDiagram
    actor P as Profissional
    participant UI as PWA ou portal
    participant I as API de identidade
    participant DB as PostgreSQL de identidade

    P->>UI: Informa credencial profissional
    UI->>I: Solicita login
    I->>DB: Consulta registro, credencial e situação
    alt Conta ativa e credencial válida
        I->>DB: Registra acesso autenticado
        I-->>UI: Sessão e permissões
        UI-->>P: Abre funções autorizadas
    else Credencial inválida ou conta inativa
        I->>DB: Registra tentativa
        I-->>UI: Autenticação recusada
    end
```

## SEQ-02 · Consultar registros no portal

```mermaid
sequenceDiagram
    actor O as Operador
    participant P as Portal
    participant C as API clínica
    participant DB as PostgreSQL clínico

    O->>P: Solicita prontuários, atendimentos ou catálogos
    P->>C: Faz consulta com a sessão
    alt Consulta autorizada
        C->>DB: Busca apenas registros permitidos e confirmados
        DB-->>C: Página de registros ou lista vazia
        C-->>P: Responde à consulta
        P-->>O: Mostra lista e detalhes
    else Sessão inválida ou acesso negado
        C-->>P: Responde com erro de acesso
        P-->>O: Informa o erro
    end
```

## SEQ-03 · Registrar ocorrência de campo

```mermaid
sequenceDiagram
    actor S as Socorrista
    participant P as PWA de campo
    participant R as Repositório local
    participant DB as IndexedDB

    S->>P: Vincula pessoa e prontuário e preenche a ficha
    P->>R: Solicita gravação com UUID e operações
    R->>DB: Grava registros e outbox na mesma transação
    alt Transação confirmada
        DB-->>R: Gravação confirmada
        R-->>P: Alterações salvas localmente
        P-->>S: Mostra salvamento e envio pendente
    else Falha de armazenamento
        DB-->>R: Transação abortada
        R-->>P: Gravação falhou
        P-->>S: Mantém rascunho e indica falha
    end
```

## SEQ-04 · Sincronizar dados de campo

```mermaid
sequenceDiagram
    participant S as Coordenador de sincronização
    participant L as IndexedDB
    participant C as API clínica
    participant DB as PostgreSQL clínico

    S->>L: Lê outbox e último cursor
    loop Operações prontas em ordem de dependência
        S->>C: Envia operação com ID e revisão base
        C->>DB: Consulta recibo ou versão do recurso
        alt Operação já confirmada com mesmo conteúdo
            C-->>S: Devolve recibo anterior
        else Revisão compatível
            C->>DB: Grava efeito, auditoria, feed e recibo
            C-->>S: Confirma operação e revisão
        else Estratégia autoriza mesclagem
            C->>DB: Grava mesclagem, auditoria, feed e recibo
            C-->>S: Confirma operação e nova revisão
        else Revisão exige resolução explícita
            C->>DB: Preserva versões e registra conflito
            C-->>S: Indica conflito
        end
        S->>L: Aplica recibo ou preserva pendência em conflito
    end
    S->>C: Solicita mudanças desde o cursor e atualiza catálogos
    C-->>S: Devolve mudanças autorizadas, cursor e catálogos
    S->>L: Aplica página e cursor na mesma transação
    Note over S,L: Sem resposta ou com sessão expirada, preservar pendências
```

## SEQ-05 · Baixar ficha em PDF

```mermaid
sequenceDiagram
    actor P as Profissional autorizado
    participant UI as Portal
    participant D as API de documentos
    participant C as API clínica

    P->>UI: Escolhe atendimento e revisão
    UI->>D: Solicita o PDF
    D->>C: Solicita revisão autorizada
    alt Revisão encontrada e permitida
        C-->>D: Entrega snapshot confirmado
        D->>D: Gera PDF e registra resultado
        D-->>UI: Retorna application/pdf
        UI-->>P: Disponibiliza download
    else Revisão ausente ou acesso negado
        C-->>D: Retorna erro
        D-->>UI: Informa indisponibilidade
    end
```

## SEQ-06 · Enviar ficha por e-mail

```mermaid
sequenceDiagram
    actor P as Profissional autorizado
    participant UI as Portal
    participant D as API de documentos
    participant C as API clínica
    participant SMTP as Serviço de e-mail
    actor R as Paciente ou familiar

    P->>UI: Confirma endereço e revisão
    UI->>D: Solicita envio com chave de idempotência
    D->>C: Obtém revisão autorizada
    C-->>D: Entrega snapshot confirmado
    D->>D: Gera PDF e registra solicitação
    D->>SMTP: Envia mensagem com PDF anexado
    alt Aceite recebido
        SMTP-->>D: Confirma aceite
        SMTP-->>R: Entrega anexo no ambiente de demonstração
        D->>D: Registra aceite do envio
    else Falha ou resposta ambígua
        D->>D: Registra falha ou resultado desconhecido
    end
    D-->>UI: Devolve estado registrado
```

## SEQ-07 · Simular conectividade

```mermaid
sequenceDiagram
    actor S as Socorrista
    participant P as PWA de campo
    participant R as Observador de rede
    participant C as Coordenador de sincronização

    S->>P: Seleciona modo offline
    P->>R: Publica modo simulado
    R->>C: Suspende novas tentativas de rede
    P-->>S: Mostra modo offline e mantém edição local
    S->>P: Seleciona modo online
    P->>R: Publica mudança
    alt Rede disponível e sessão autorizada
        R->>C: Solicita tentativa de sincronização
        C-->>P: Informa andamento
    else Rede indisponível ou sessão expirada
        P-->>S: Indica por que o envio aguarda
    end
```
