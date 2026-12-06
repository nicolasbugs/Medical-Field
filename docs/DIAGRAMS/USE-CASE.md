# Casos de uso entregues

Os fluxos especificados para implementação estão no [catálogo de casos de uso planejados](PLANNED-USE-CASES.md), com os respectivos [diagramas de sequência](SEQUENCE.md). O índice abaixo recebe os fluxos conforme forem implementados e exercitados.

Ao entregar um fluxo, adicione uma linha no índice e uma seção `## UC-NN · Nome do fluxo`. Inclua ator, precondições, fluxo principal, exceções verificadas e um diagrama Mermaid. Preserve os IDs já publicados.

| ID | Fluxo |
| --- | --- |
| UC-01 | [Autenticar profissional](#uc-01--autenticar-profissional) |
| UC-03 | [Cadastrar pessoa provisória offline](#uc-03--cadastrar-pessoa-provisória-offline) |
| UC-04 | [Sincronizar cadastro provisório](#uc-04--sincronizar-cadastro-provisório) |
| UC-08 | [Editar identificação offline](#uc-08--editar-identificação-offline) |
| UC-09 | [Manter catálogo de medicamentos pela API](#uc-09--manter-catálogo-de-medicamentos-pela-api) |
| UC-10 | [Registrar prontuário e atendimento offline](#uc-10--registrar-prontuário-e-atendimento-offline) |
| UC-11 | [Gerar e enviar ficha em PDF de teste](#uc-11--gerar-e-enviar-ficha-em-pdf-de-teste) |

## UC-01 · Autenticar profissional

- **Ator.** Socorrista na PWA ou profissional no portal.
- **Precondições.** Conexão com o serviço de identidade e registro profissional ativo provisionado. A PWA já tem um ID UUID estável do dispositivo.
- **Fluxo principal.** O profissional informa tipo, emissor, número de registro e senha. A identidade localiza o registro normalizado, verifica o hash scrypt e a situação da conta e emite um JWT assinado com audiência das APIs e escopos do papel. O portal e a PWA mantêm o token só em memória. A PWA associa o ID estável do dispositivo ao JWT de sincronização.
- **Exceções verificadas.** Credencial incorreta ou conta inativa responde `401` com o mesmo código. Entrada inválida responde `400`. Conta sem papel permitido responde `403`. A auditoria registra apenas metadados da rota. A PWA recupera o perfil ativo ao reabrir sem rede. Encerrar a sessão bloqueia o trabalho e preserva a fila para o profissional responsável. Outra aba rejeita gravações, novos envios e recibos da ativação encerrada e oculta seus dados ao recuperar o foco. Se a exclusão da ativação falhar, a interface oferece nova tentativa e mantém o bloqueio após reabrir. Pendências antigas sem autoria permanecem bloqueadas. Cadastros e fichas antigas já confirmadas ficam disponíveis em modo somente leitura.
- **Evidência.** Testes da API cobrem emissão e verificação do JWT, escopos de campo e portal, conta inativa, senha incorreta, ID do dispositivo e ausência de parâmetros de consulta nos logs. Os testes de interface e armazenamento verificam reabertura offline, isolamento entre profissionais, atualização do IndexedDB v3 com consulta de ficha, preservação da fila antiga, reenvio bloqueado quando outra aba encerra a sessão durante o recebimento, tentativa de gravação por uma aba revogada e nova tentativa após falha na exclusão do perfil seguida de reabertura. Em PostgreSQL 16 descartável, `npm run migrate` criou uma versão e `npm run seed:demo` criou um profissional sintético com papéis `field` e `portal`. Na integração HTTP, os dois logins retornaram o mesmo profissional; o token de campo consultou `/medicamentos` com `200`, o token do portal consultou `/atendimentos` com `200` e o token de campo recebeu `403` na API de documentos. O banco foi executado na porta local `15433` porque a `15432` já estava ocupada. A apresentação integral na VM da Univates permanece pendente.

```mermaid
sequenceDiagram
    actor P as Profissional
    participant U as PWA ou portal
    participant I as API de identidade
    participant R as PostgreSQL identity
    participant C as API clínica

    P->>U: Informa registro e senha
    U->>I: POST /auth/login
    I->>R: Busca registro, hash, situação e papéis
    R-->>I: Profissional e papéis
    I->>I: Normaliza registro e verifica scrypt
    alt Conta ativa e senha válida
        I-->>U: JWT assinado, audiência e escopos
        U->>C: Usa sessão nas rotas autorizadas
        C-->>U: Confirma autorização
        U-->>P: Exibe sessão ativa
    else Credencial inválida ou conta inativa
        I-->>U: 401 invalid_credentials
        U-->>P: Informa falha sem revelar qual campo divergiu
    end
```

## UC-03 · Cadastrar pessoa provisória offline

- **Ator.** Socorrista no cliente de campo.
- **Precondição.** O profissional entrou com conexão e o service worker já preparou a interface para uso offline.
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
- **Exceções verificadas.** Após perda da resposta, reenvia a mesma operação e recebe o mesmo recibo sem duplicar cadastro. Sem sessão, a pendência permanece. Quando ainda há dependências pendentes, a sincronização informa que há operações aguardando confirmação. Conflito retorna `409` e falha de gravação da auditoria reverte a transação clínica.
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

## UC-11 · Gerar e enviar ficha em PDF de teste

- **Ator.** Profissional com sessão fornecida pelo serviço de identidade.
- **Precondições.** A API clínica confirmou o atendimento; a sessão contém `clinical:read` e `documents:read`, e para envio também `documents:send`. O capturador SMTP local e o banco do serviço de documentos estão configurados.
- **Resultado.** O portal lista o atendimento, baixa a ficha PDF e, após digitar e confirmar um endereço, envia o mesmo conteúdo PDF ao capturador SMTP. O serviço registra estado e metadados de auditoria sem registrar o endereço ou conteúdo clínico nos logs HTTP.
- **Fluxo principal exercitado.** O portal lista atendimentos confirmados, baixa a ficha e envia o PDF após confirmação do destinatário. Na integração local, o PostgreSQL 16-alpine recebeu as migrações clínicas 001–004 e a migração de documentos 001. Seis recursos clínicos sintéticos foram confirmados pela API. No navegador, o portal listou um atendimento, baixou o PDF e mostrou `accepted`. A API do Mailpit confirmou a mensagem para `portal@example.com` com um anexo `application/pdf` de 2966 bytes e uma página; o texto extraído do anexo coincidiu com o PDF obtido pela API. A entrega ficou `accepted` no PostgreSQL.
- **Idempotência exercitada.** Repetir pela API a requisição com a mesma chave e o mesmo profissional retornou o mesmo ID de entrega e manteve a contagem de mensagens no Mailpit, sem gerar um segundo envio. A chave é exclusiva por profissional. Os testes também cobrem chave estável e sua recuperação após recarregar o portal.
- **Exceções verificadas em testes.** Destinatário inválido ou não confirmado não gera envio. Uma falha SMTP produz estado `unknown`; falha ao persistir o aceite mantém `pending`. Repetir a mesma chave não envia novamente, e alterar destinatário com a mesma chave responde `409`. Os logs não incluem endereço ou conteúdo clínico.
- **Evidência e limite.** `node scripts/check-tests.mjs` passou localmente e na VM, assim como os builds das duas aplicações. A [receita reproduzível local](../DOCKER.md#reproduzir-a-integração-do-uc-11) foi executada em banco isolado: seis operações sintéticas confirmadas, lista com um atendimento, PDF HTTP 200 de 2972 bytes, envio `accepted`, replay com o mesmo ID e contagem Mailpit estável em três mensagens; o anexo era um `application/pdf` de 2972 bytes e o PostgreSQL registrou `accepted`. Na VM Univates, a API confirmou pessoa, prontuário e atendimento sintéticos; a API de documentos retornou PDF HTTP 200 de 3002 bytes, registrou o envio como `accepted`, e o Mailpit recebeu o anexo `application/pdf` de 3002 bytes para `portal@example.com`. Com o mesmo profissional e a mesma chave, o replay retornou o mesmo ID sem aumentar a contagem de mensagens. No navegador da VM, o portal listou atendimentos confirmados, baixou a ficha e exibiu o aceite do envio; o Mailpit confirmou o anexo PDF. A sessão usada na apresentação foi sintética; a integração com o serviço de identidade e o roteiro integral de apresentação ainda estão pendentes.

```mermaid
sequenceDiagram
    actor P as Profissional
    participant U as Portal
    participant D as API de documentos
    participant C as API clínica
    participant S as SMTP local de testes
    participant DB as PostgreSQL documents

    P->>U: Aplica token de sessão em memória
    U->>D: Lista atendimentos com Bearer
    D->>C: Consulta lista confirmada com o mesmo token
    C-->>D: Atendimentos persistidos
    D-->>U: Lista autorizada
    P->>U: Seleciona atendimento e baixa PDF
    U->>D: GET ficha.pdf com Bearer
    D->>C: Consulta registros clínicos confirmados
    C-->>D: Pessoa, sinais vitais, triagem e medicamentos
    D-->>U: PDF da ficha
    P->>U: Digita e confirma destinatário
    U->>D: POST envios com chave UUID e confirmação
    D->>DB: Consulta chave por profissional
    alt Chave já registrada
        D-->>U: Retorna estado salvo sem novo SMTP
    else Chave nova
        D->>C: Consulta atendimento confirmado
        D->>DB: Reserva chave com estado pending
        D->>S: Envia anexo PDF
        S-->>D: Aceita mensagem
        D->>DB: Atualiza entrega accepted
        D-->>U: Retorna estado sem dados clínicos no log
    end
```
