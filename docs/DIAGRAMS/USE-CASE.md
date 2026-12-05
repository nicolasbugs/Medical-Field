# Casos de uso entregues

Os fluxos especificados para implementação estão no [catálogo de casos de uso planejados](PLANNED-USE-CASES.md), com os respectivos [diagramas de sequência](SEQUENCE.md). O índice abaixo recebe os fluxos conforme forem implementados e exercitados.

Ao entregar um fluxo, adicione uma linha no índice e uma seção `## UC-NN · Nome do fluxo`. Inclua ator, precondições, fluxo principal, exceções verificadas e um diagrama Mermaid. Preserve os IDs já publicados.

| ID | Fluxo |
| --- | --- |
| UC-03 | [Cadastrar pessoa provisória offline](#uc-03--cadastrar-pessoa-provisória-offline) |
| UC-04 | [Sincronizar cadastro provisório](#uc-04--sincronizar-cadastro-provisório) |
| UC-08 | [Editar identificação offline](#uc-08--editar-identificação-offline) |
| UC-09 | [Manter catálogo de medicamentos pela API](#uc-09--manter-catálogo-de-medicamentos-pela-api) |
| UC-10 | [Registrar prontuário e atendimento offline](#uc-10--registrar-prontuário-e-atendimento-offline) |

## UC-03 · Cadastrar pessoa provisória offline

- **Ator.** Socorrista no cliente de campo.
- **Precondição.** A PWA foi aberta com conexão e o service worker já preparou a interface para uso offline.
- **Fluxo principal.** O socorrista informa um nome declarado ou deixa o campo vazio e salva. O IndexedDB grava o cadastro e a operação pendente na mesma transação. Após recarregar sem rede, a lista mostra o cadastro salvo e o envio pendente.
- **Exceções verificadas.** Se a preparação offline falhar na primeira abertura, a interface informa o erro e mantém o formulário bloqueado. Se a gravação da operação falhar, a transação desfaz a criação da pessoa.
- **Evidência.** Executar `node scripts/check-tests.mjs` na raiz. No [emulador Android](../DOCKER.md#pwa-no-emulador-android), abrir o build uma vez, desativar a rede e criar um cadastro com nome e outro sem nome. Recarregar sem acesso ao servidor e conferir os dois cadastros pendentes. O cenário foi exercitado no Chrome de um AVD Pixel 8a configurado com 800 px de largura para o teste.

Esta é a etapa local do [registro de ocorrência planejado](PLANNED-USE-CASES.md#uc-03--registrar-ocorrência-de-campo).

```mermaid
sequenceDiagram
    actor S as Socorrista
    participant P as PWA
    participant B as IndexedDB

    S->>P: Salva cadastro provisório sem rede
    P->>B: Grava pessoa e operação pendente na mesma transação
    alt Transação confirmada
        B-->>P: Confirma as duas gravações
        P-->>S: Mostra cadastro salvo e envio pendente
        S->>P: Recarrega sem rede
        P->>B: Consulta os cadastros locais
        B-->>P: Retorna o cadastro provisório
        P-->>S: Exibe o cadastro na lista
    else Falha de gravação
        B-->>P: Aborta a transação
        P-->>S: Informa a falha
    end
```

## UC-04 · Sincronizar cadastro provisório

- **Ator.** Socorrista no cliente de campo.
- **Precondições.** Há cadastro pendente no IndexedDB e o profissional tem sessão válida.
- **Fluxo principal.** A PWA envia a operação estável à API. A API confirma pessoa, recibo idempotente e auditoria na mesma transação. A PWA remove a operação e marca a pessoa sincronizada somente após receber a confirmação.
- **Exceções verificadas.** Após perda da resposta, reenvia a mesma operação e recebe o mesmo recibo sem duplicar cadastro. Sem sessão, a pendência permanece. Conflito retorna `409` e falha de gravação da auditoria reverte a transação clínica.
- **Evidência.** `node scripts/check-tests.mjs`; `node scripts/check-delivery.mjs`; execução integrada com PostgreSQL local e Chrome: repetição após resposta perdida manteve uma pessoa e um recibo, credencial ausente foi recusada, conflito retornou `409` e falha de auditoria reverteu a escrita.

```mermaid
sequenceDiagram
    actor S as Socorrista
    participant P as PWA
    participant B as IndexedDB
    participant A as API clínica
    participant D as PostgreSQL

    S->>P: Solicita sincronização
    P->>B: Lê operação pendente com ID estável
    B-->>P: Retorna operação
    P->>A: POST /sync/operations
    A->>D: Grava pessoa, recibo e auditoria
    D-->>A: Confirma transação
    A-->>P: Retorna recibo confirmado
    P->>B: Remove operação e marca pessoa sincronizada
    P-->>S: Mostra sincronização concluída
    alt Resposta perdida
        P->>A: Reenvia a mesma operação
        A->>D: Consulta recibo idempotente
        D-->>A: Retorna recibo existente
        A-->>P: Confirma sem duplicar pessoa
    else Conflito ou autenticação inválida
        A-->>P: Retorna 409 ou 401
        P-->>S: Mantém pendência e informa o estado
    end
```

## UC-08 · Editar identificação offline

- **Ator.** Socorrista no cliente de campo.
- **Precondições.** Existe uma pessoa no IndexedDB e a PWA está disponível offline. O envio usa uma sessão profissional válida.
- **Fluxo principal.** O socorrista acrescenta ou corrige dados de identificação. O tablet conserva o UUID da pessoa e grava alteração e operação na mesma transação. Os dados reaparecem ao reabrir a PWA. A PWA espera o recibo da criação ou da edição anterior para preencher a versão de base. A API compara versões, grava a alteração e sua autoria e devolve o recibo. O tablet confirma a edição após receber o recibo correspondente.
- **Exceções verificadas.** Um formulário inválido ou falha de gravação deixa o cadastro anterior intacto. Se a resposta se perder, a PWA repete o mesmo envio. Quando a sessão expira ou há `409` por versão divergente ou documento duplicado, a edição local continua pendente.
- **Evidência.** `node scripts/check-tests.mjs` executa os testes de gravação atômica, reabertura, encadeamento, reenvio após perda de resposta e rejeição de identificação inválida, versão divergente ou documento duplicado.

```mermaid
sequenceDiagram
    actor S as Socorrista
    participant P as PWA
    participant B as IndexedDB
    participant A as API clínica
    participant D as PostgreSQL

    S->>P: Edita identificação sem rede
    P->>B: Grava pessoa e operação de edição atomicamente
    B-->>P: Confirma a gravação local
    P-->>S: Exibe dados editados e envio pendente
    opt Depende de criação ou edição anterior
        A-->>P: Envia recibo da operação anterior
        P->>B: Registra versão de base da edição
    end
    P->>A: Envia edição com ID e versão de base
    alt Edição confirmada
        A->>D: Atualiza pela versão, grava auditoria e recibo
        A-->>P: Confirma a nova versão
        P->>B: Confirma edição e retira operação da fila
    else Versão divergente ou documento duplicado
        A->>D: Registra metadados do conflito
        A-->>P: Retorna 409
        P-->>S: Informa o conflito e mantém a edição pendente
    end
```

## UC-09 · Manter catálogo de medicamentos pela API

- **Ator.** Profissional autorizado usando um cliente HTTP.
- **Precondições.** A API clínica e o catálogo estão disponíveis. A sessão tem `clinical:sync` para consultar e inclui `clinical:medications:write` para criar, editar ou arquivar.
- **Resultado.** O medicamento pode ser criado, consultado, atualizado e arquivado com registro de autoria. Arquivos históricos podem continuar a referenciar o UUID original.
- **Fluxo principal.** Enviar um código e nome válidos. Consultar o item pela lista ou pelo UUID. Atualizar seus dados enquanto estiver ativo e arquivar ao retirá-lo de uso. A lista exibe os ativos e a consulta individual mantém acesso ao registro arquivado.
- **Exceções verificadas.** A API rejeita sessão inválida, dados inválidos, código duplicado ou edição de item arquivado. O arquivamento repetido mantém o resultado e a auditoria original. Falha da auditoria reverte a mutação.
- **Evidência.** `go test -count=1 -run TestMedicationCatalog ./internal/clinical`, em `services/clinical`, exercita as rotas HTTP com persistência de teste. `node scripts/check-tests.mjs` executa a suíte completa.

```mermaid
sequenceDiagram
    actor P as Profissional
    participant A as API clínica
    participant D as Persistência clínica

    P->>A: Cria ou edita medicamento com sessão válida
    A->>D: Grava medicamento e auditoria na mesma transação
    A-->>P: Retorna o item confirmado
    P->>A: Arquiva por UUID
    A->>D: Atualiza active e grava autoria
    A-->>P: Retorna 204
    P->>A: Consulta lista e item arquivado
    A-->>P: Exclui arquivado da lista e mantém consulta por UUID
```

## UC-10 · Registrar prontuário e atendimento offline

- **Ator.** Socorrista no cliente de campo.
- **Precondições.** A PWA está disponível offline. Existe uma pessoa no dispositivo, inclusive com identificação pendente. Para registrar uma administração, o catálogo local já foi recebido. Envio e recebimento usam sessão clínica válida.
- **Resultado.** O prontuário, o atendimento e os registros clínicos permanecem consultáveis no dispositivo após reabrir. O servidor preserva vínculos, autoria e identificadores na sincronização.
- **Fluxo principal.** O socorrista abre a pessoa, cria o prontuário quando necessário e registra o atendimento. Acrescenta sinais vitais e componentes do Glasgow, informa o protocolo e a classificação de triagem e registra medicamentos administrados com os dados informados. A PWA salva cada registro com sua operação. Na reconexão, a confirmação pai libera os envios filhos. A API grava cada registro com o recibo e o evento de autoria.
- **Exceções verificadas.** Glasgow aceita olhos de 1 a 4, verbal de 1 a 5 e motor de 1 a 6; temperatura aceita de 0 a 100 °C. Falha ao gravar na fila reverte a alteração local. Perda de resposta mantém o mesmo identificador para reenvio e segura os descendentes. Conflito da criação pai mantém a cadeia pendente. Falha de catálogo preserva a cópia anterior.
- **Evidência.** `node scripts/check-tests.mjs` exercita as rotas, a migração do IndexedDB, o fluxo de tela, as transações locais e o reenvio ordenado com dados sintéticos.

```mermaid
sequenceDiagram
    actor S as Socorrista
    participant P as PWA
    participant I as IndexedDB
    participant A as API clínica
    participant D as PostgreSQL

    S->>P: Registra atendimento e observações sem rede
    P->>I: Grava cada registro com sua operação
    S->>P: Reabre a ficha local
    P->>I: Consulta prontuário e atendimento
    loop Pessoa, prontuário, atendimento e registros clínicos
        P->>A: Envia após confirmação da dependência
        A->>D: Grava registro, recibo e autoria
        alt Recibo recebido
            A-->>P: Confirma a operação
            P->>I: Marca registro e libera operação filha
        else Conflito ou perda da resposta
            P->>I: Preserva a operação e os descendentes
        end
    end
```
