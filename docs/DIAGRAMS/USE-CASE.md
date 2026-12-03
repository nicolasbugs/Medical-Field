# Casos de uso entregues

Os fluxos especificados para implementação estão no [catálogo de casos de uso planejados](PLANNED-USE-CASES.md), com os respectivos [diagramas de sequência](SEQUENCE.md). O índice abaixo recebe os fluxos conforme forem implementados e exercitados.

Ao entregar um fluxo, adicione uma linha no índice e uma seção `## UC-NN · Nome do fluxo`. Inclua ator, precondições, fluxo principal, exceções verificadas e um diagrama Mermaid. Preserve os IDs já publicados.

| ID | Fluxo |
| --- | --- |
| UC-03 | [Cadastrar pessoa provisória offline](#uc-03--cadastrar-pessoa-provisória-offline) |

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
