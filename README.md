# Medical-Field

Prontuário de emergência para equipes de atendimento pré-hospitalar. O cliente de campo foi desenhado para registrar dados no dispositivo durante uma queda de conexão e sincronizá-los quando a rede voltar. A emergência hospitalar consulta os atendimentos confirmados no portal e pode baixar a ficha em PDF ou enviá-la por e-mail.

Trabalho final de Arquiteturas de Software da Univates. A primeira etapa implementada é o cadastro provisório local na PWA de campo. [Executar no emulador Android](docs/DOCKER.md#pwa-no-emulador-android)

## Arquitetura

| Camada | Componentes previstos |
| --- | --- |
| **Interfaces** | PWA de campo e portal administrativo em React e TypeScript. |
| **Serviços** | Identidade em TypeScript e Fastify, prontuário e sincronização em Go e Gin, documentos em Python e FastAPI. |
| **Persistência** | IndexedDB no cliente de campo e PostgreSQL na VM da Univates, com dados separados por serviço. |

O fluxo começa com **pessoa → prontuário → atendimento**. A alteração e a operação pendente são gravadas juntas no dispositivo. Depois da reconexão, o servidor confirma cada operação e reconhece reenvios pelo mesmo identificador. O portal exibe os registros já confirmados. [Arquitetura e padrões de projeto](docs/ARCHITECTURE.md)

## Documentação

| Assunto | Documento |
| --- | --- |
| Problema, público e etapas | [Proposta do produto](docs/PROPOSAL.md) |
| Requisitos, regras, APIs e roteiro de apresentação | [Documentação de software](docs/DOCUMENTATION.md) |
| Estrutura de pastas e responsabilidades | [Estrutura do repositório](docs/ARCHITECTURE.md#estrutura-do-repositório) |
| Tabelas, relações, dados locais e sincronização | [Modelo de dados](docs/DATA-MODEL.md) |
| Paleta, tipografia, componentes e contraste | [Design system](docs/DESIGN.md) |
| Fluxos planejados em Mermaid | [Casos de uso](docs/DIAGRAMS/PLANNED-USE-CASES.md) e [diagramas de sequência](docs/DIAGRAMS/SEQUENCE.md) |
| Registro dos fluxos demonstrados | [Catálogo de casos de uso entregues](docs/DIAGRAMS/USE-CASE.md) |
| Configuração local e implantação na VM | [Ambiente de desenvolvimento](docs/DOCKER.md) |

## Verificações disponíveis

Na raiz do repositório, com Git e Node.js instalados:

```sh
node scripts/check-delivery.mjs
node --test scripts/tests/hooks.test.mjs
```

O primeiro comando confere o diff e o índice de casos de uso. O segundo exercita os hooks em repositórios temporários. O guia de desenvolvimento acompanha a futura configuração da stack. [Convenções do Codex e hooks](docs/CODEX.md) · [Índice para os agentes](AGENTS.md)
