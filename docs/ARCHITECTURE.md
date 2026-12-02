# Arquitetura

## Sumário

- [Três camadas](#três-camadas)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Sincronização](#sincronização)
- [Padrões de projeto](#padrões-de-projeto)

## Três camadas

```mermaid
flowchart TB
    subgraph Presentation["1. Interfaces"]
        Client["Cliente de campo · GUI offline-first"]
        Portal["Portal administrativo · GUI web"]
    end
    subgraph Services["2. Serviços"]
        Identity["Identidade · TypeScript / Fastify"]
        Clinical["Clínico e sincronização · Go / Gin"]
        Documents["Documentos e e-mail · Python / FastAPI"]
    end
    subgraph Data["3. Persistência"]
        Local["IndexedDB · no dispositivo"]
        Central["PostgreSQL · na VM"]
    end
    Client -->|grava e consulta localmente| Local
    Client -->|login e renovação de sessão| Identity
    Client -->|envia e recebe alterações| Clinical
    Portal -->|login| Identity
    Portal -->|consultas autorizadas| Clinical
    Portal -->|PDF e e-mail| Documents
    Documents -->|consulta ficha por API| Clinical
    Identity --> Central
    Clinical --> Central
    Documents --> Central
```

O enunciado exige três APIs autônomas em linguagens diferentes. A proposta reúne as três na camada de serviços e usa uma instância de PostgreSQL para facilitar a demonstração. Cada serviço controla suas tabelas, migrações e acesso. Consultas entre serviços passam pelos respectivos contratos HTTP. O encaminhamento de rotas e o TLS podem ficar em um proxy na VM.

| Componente | Base do desenho |
| --- | --- |
| Cliente de campo | PWA responsiva em React, TypeScript e Vite. IndexedDB para dados e fila local. Service worker para carregar a interface offline depois do primeiro acesso. |
| Portal | React, TypeScript e Vite, com navegação e permissões próprias. |
| Serviços | Identidade em TypeScript/Fastify, clínico e sincronização em Go/Gin, documentos em Python/FastAPI. |
| Persistência central | PostgreSQL com isolamento por serviço. |
| Ambiente | Desenvolvimento com Compose como opção. Implantação e validação na VM da Univates. |

## Estrutura do repositório

O monorepo tem duas aplicações, três serviços e uma área de implantação. O esqueleto contém as pastas de primeiro nível de cada módulo. Os subdiretórios da referência abaixo entram quando o fluxo que os usa for autorizado.

```mermaid
flowchart TB
    repo["Medical-Field"]
    repo --> apps["apps/ · interfaces"]
    repo --> services["services/ · APIs independentes"]
    repo --> deploy["deploy/ · proxy e VM"]
    repo --> docs["docs/ · requisitos e diagramas"]
    repo --> scripts["scripts/ · verificações e suítes"]

    apps --> field["field/ · PWA React + TypeScript"]
    apps --> portal["portal/ · React + TypeScript"]
    field --> storage["src/storage/ · IndexedDB e migrações locais"]
    field --> fieldFlow["src/features/ e src/sync/"]
    portal --> portalFlow["src/features/ e src/api/"]

    services --> identity["identity/ · TypeScript / Fastify"]
    services --> clinical["clinical/ · Go / Gin"]
    services --> documents["documents/ · Python / FastAPI"]
    identity --> identityData["migrations/ · identity"]
    clinical --> clinicalData["migrations/ · clinical"]
    documents --> documentsData["migrations/ · documents"]
```

```text
Medical-Field/
├── apps/
│   ├── field/                   PWA do socorrista
│   │   ├── src/features/        Telas e casos de uso organizados por fluxo
│   │   ├── src/storage/         IndexedDB, migrações locais e repositórios
│   │   ├── src/sync/            Coordenação, rede, outbox e cliente HTTP
│   │   └── tests/
│   └── portal/                  Portal administrativo
│       ├── src/features/        Telas de consulta e exportação
│       ├── src/api/             Clientes HTTP do portal
│       └── tests/
├── services/
│   ├── identity/                TypeScript / Fastify
│   │   ├── src/                 Login, permissões, HTTP e persistência
│   │   ├── migrations/          Schema identity
│   │   └── tests/
│   ├── clinical/                Go / Gin
│   │   ├── cmd/api/             Entrada do processo HTTP
│   │   ├── internal/            Pessoas, prontuários, atendimento e sincronização
│   │   └── migrations/          Schema clinical
│   └── documents/               Python / FastAPI
│       ├── app/                 Fachada, PDF e adaptador SMTP
│       ├── migrations/          Schema documents
│       └── tests/
├── deploy/                      Proxy, configuração e implantação na VM
├── docs/                       Requisitos, arquitetura, dados e diagramas
├── scripts/                    Verificações e registro de suítes de teste
└── AGENTS.md                   Índice para os agentes e convenções do projeto
```

- Organize módulos por fluxo. A rota traduz entrada e saída HTTP, o caso de uso aplica regras e o adaptador trata persistência ou transporte.
- Mantenha testes Go junto ao pacote em arquivos `*_test.go`. Mantenha testes dos demais módulos junto ao fluxo ou no diretório `tests/`, conforme a convenção da ferramenta escolhida. Registre a suíte de cada módulo. [TDD e hooks](CODEX.md#testes-obrigatórios)
- Mantenha as migrações com o responsável pelos dados. Cada serviço acessa apenas o próprio schema. O portal consulta as APIs, e apenas o campo grava no IndexedDB. [Modelo de dados](DATA-MODEL.md)
- Publique o cliente de campo com o service worker restrito à sua interface. O cache de arquivos da PWA exclui as respostas clínicas das APIs. Os dados da operação offline são controlados pelo IndexedDB.

## Sincronização

1. O cliente cria o UUID do registro e o ID da operação. Persiste a alteração e a outbox na mesma transação.
2. Quando a rede e a sessão permitem, envia as operações pendentes na ordem das dependências. O botão de simulação controla o envio de rede sem interromper o acesso local.
3. O servidor grava o efeito, a auditoria da alteração e a chave de idempotência na mesma transação. Uma tentativa repetida com a mesma operação e o mesmo conteúdo recebe o resultado original.
4. O cliente confirma a operação somente após receber o resultado. Na leitura incremental, aplica as mudanças e atualiza o cursor na mesma transação local.
5. Se a revisão esperada divergir, o servidor retorna conflito. O cliente preserva a operação e indica que a alteração precisa de revisão. Campos clínicos concorrentes exigem resolução explícita com trilha de auditoria.

O primeiro login depende da rede. A política de sessão local e o comportamento após expiração ainda precisam ser definidos e exercitados na demonstração. Cada API valida identidade e permissões. A rota de login permite credenciais sem token e também gera log de acesso. Veja [ordem, versões e recebimento](DATA-MODEL.md#contrato-entre-os-bancos).

## Padrões de projeto

Adotamos os três padrões sugeridos no enunciado e três de livre escolha. Cada aplicação abaixo está planejada. A revisão deve associá-la ao código e à evidência antes de marcá-la como demonstrada.

| ID | Padrão | Local na estrutura e aplicação | Evidência para a apresentação |
| --- | --- | --- | --- |
| PP-01 | Repository | Em `apps/field/src/storage/`, o caso de uso depende de um contrato de repositório. A implementação local encapsula o IndexedDB. A integração remota usa a API clínica. | Criar e consultar pela interface sem rede e mostrar o repositório acionado. |
| PP-02 | Strategy | Em `services/clinical/internal/`, a sincronização escolhe uma estratégia conforme o tipo de alteração. Uma pode combinar campos independentes. Para campos clínicos concorrentes, outra preserva as versões para revisão. | Exercitar as duas decisões, mostrando mesclagem permitida e conflito que exige revisão. |
| PP-03 | Observer | Em `apps/field/src/sync/`, o coordenador observa a rede e o simulador. A volta ao modo online dispara uma tentativa de envio. | Gravar offline, voltar ao modo online e ver a fila iniciar o envio. |
| PP-04 | Command | Em `apps/field/src/sync/` e `services/clinical/internal/`, cada alteração vira um comando com tipo, payload e ID estável. O serviço o despacha para o caso de uso correspondente. | Reenviar o comando após uma perda de resposta e confirmar um único efeito. |
| PP-05 | Adapter | Em `services/documents/app/`, um adaptador implementa o contrato de envio usando SMTP. O caso de uso chama o contrato de e-mail. | Substituir o adaptador por um dublê no teste unitário e usar o capturador SMTP na demonstração. |
| PP-06 | Facade | Em `services/documents/app/`, a fachada oferece baixar e enviar ficha. Ela coordena a revisão autorizada, a geração do PDF e o registro do resultado. | Baixar e enviar pelo portal e conferir que ambas as ações usam a mesma revisão. |

Transactional Outbox mantém o dado local e o comando pendente na mesma transação. Middleware aplica autenticação e registra a auditoria HTTP em cada serviço. Esses mecanismos complementam os seis padrões da tabela.
