# Convenções e automação do Codex

O Medical-Field usa arquivos nativos do Codex. As convenções comuns ficam no [AGENTS.md](../AGENTS.md), os procedimentos em `.agents/skills/` e os perfis opcionais em `.codex/agents/`.

## Adaptação do Frohsinn

| Referência | Adaptação |
| --- | --- |
| `CLAUDE.md` e regras por caminho | `AGENTS.md` reúne idioma, responsabilidade das camadas, migrações e critérios de verificação. |
| `tela-crud` e `tdd-ciclo` | `fluxo-offline` cobre a entrega vertical, a transação local, o reenvio e a verificação no cliente real. O teste de regressão é direcionado ao comportamento alterado. |
| `diagram-workflow` | `diagramas-medical-field` mantém o catálogo de casos de uso entregue. Diagramas de sequência são opcionais quando ajudam a explicar a interação. |
| `novo-padrao` | `evoluir-padroes` registra convenções confirmadas na superfície apropriada e orienta como validar mudanças na automação. |
| `commit-workflow` e `github-task-workflow` | `fluxo-git` preserva o trabalho existente e limita operações remotas à tarefa autorizada. |
| Agentes especializados | Dois papéis para manter a implementação e a revisão de código em agentes diferentes. |
| Hooks de qualidade, commit e TDD | `Stop` confere o diff e o catálogo. O Git verifica a mensagem, o staging e as suítes. O Codex sinaliza tentativas de desabilitar a verificação nos comandos de Git. |

A configuração reduz a dependência de ferramentas específicas antes da escolha da stack. A proteção offline exige migrações versionadas depois que um esquema estiver em uso. Formatação, análise estática e testes por linguagem serão definidos com os primeiros módulos executáveis.

## Perfis

- [`escritor`](../.codex/agents/escritor.toml) começa a implementação somente quando o usuário pedir explicitamente. Aplica SOLID, KISS, DRY e YAGNI e entrega os resultados de RED, GREEN e da suíte completa.
- [`qualidade`](../.codex/agents/qualidade.toml) faz revisão de código e relata achados sem editar. Confere se o teste demonstra o comportamento, se a falha inicial foi pelo motivo certo e se a evidência sustenta os critérios de apresentação.

## Hooks de commit e push

Na raiz do clone, ative os hooks com `git config --local core.hooksPath .githooks`. Confirme com `git config --local --get core.hooksPath`.

Use nomes que descrevam a mudança, como `feat/cadastro-provisorio-offline`. O `prepare-commit-msg` recusa commits em branches cujo nome contenha `codex` em qualquer combinação de maiúsculas e minúsculas. O `pre-push` aplica a mesma regra ao nome da branch de destino e permite remover branches antigas. Renomeie a branch local com `git branch -m <novo-nome>` antes de continuar.

O `prepare-commit-msg` exige a identidade de `nicolasbugs` no autor e no committer, conforme [a configuração do projeto](../.githooks/identity.conf). No clone, configure o nome e o endereço `noreply` do GitHub com `git config --local user.name` e `git config --local user.email`. Verifique com `git var GIT_AUTHOR_IDENT` e `git var GIT_COMMITTER_IDENT`. O hook confere metadados locais de autoria. A verificação criptográfica de identidade dependeria de assinatura dos commits.

O `commit-msg` lê a mensagem efetiva do Git. Recusa a palavra inteira `and` no assunto, inclusive em maiúsculas, e o trailer `Co-authored-by` na mensagem. Quando houver duas mudanças, separe-as no staging e escreva um assunto para cada commit.

O `pre-commit` lê os bytes no staging e bloqueia texto com UTF-8 inválido ou bytes nulos antes de executar a suíte. Para corrigir, salve o arquivo em UTF-8 e execute `git add` novamente. Arquivos genuinamente binários devem ser declarados com `-text` em `.gitattributes`. Execute `node scripts/check-utf8.mjs` na raiz com o staging preparado para conferir antes do commit.

## Testes obrigatórios

Siga a [skill de TDD](../.agents/skills/ciclo-tdd/SKILL.md) para cada implementação ou correção. Registre RED e GREEN pelo mesmo comportamento e execute a suíte completa antes de solicitar revisão.

O `pre-commit` exige uma suíte cadastrada para cada módulo com código em `apps/` ou `services/`, junto com teste do mesmo módulo em alterações de implementação. Ele barra marcadores comuns de teste pulado, focado ou com falha esperada quando introduzidos no diff. Também detecta entradas de teste fora do índice e executa todas as suítes registradas. Uma falha impede o commit.

O cadastro fica em `scripts/test-suites.json` e cada entrada indica `directory` e `runner`. Os runners disponíveis são `npm` (`npm --ignore-scripts test`), `go` (`go test -count=1 ./...`) e `pytest` (`python -m pytest`). Para npm, o script `test` deve executar `node --test` ou `vitest run` sem filtros. O cadastro começa vazio porque ainda não há módulos do produto.

O processo de teste usa um ambiente sem opções herdadas que possam filtrar a suíte ou fazer o Node pular seus testes.

Execute `node scripts/check-tests.mjs` para rodar as suítes do produto. Execute `node --test scripts/tests/hooks.test.mjs` para validar a automação em um repositório temporário.

O Codex precisa confiar em `.codex/hooks.json` para aplicar o bloqueio adicional nos comandos Git. A revisão de `qualidade` confere o histórico RED/GREEN e verifica se o teste está ligado à mudança. Os hooks Git são locais de cada clone.

## Hook de qualidade

O Codex descobre [`.codex/hooks.json`](../.codex/hooks.json) em projeto confiável e pede que o usuário revise a definição antes da primeira execução. O hook usa Git e Node.js disponíveis no PATH. Sinaliza problemas sem editar arquivos, publicar alterações ou fechar o turno com erro.

Para rodar a mesma verificação a partir da raiz, execute `node scripts/check-delivery.mjs`. O comando manual retorna código diferente de zero se houver falha. O diff cobre alterações rastreadas em relação a `HEAD`. O catálogo também é lido diretamente, inclusive quando o arquivo é novo.

Referências do Codex para [instruções](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [skills](https://learn.chatgpt.com/docs/build-skills), [subagentes](https://learn.chatgpt.com/docs/agent-configuration/subagents) e [hooks](https://learn.chatgpt.com/docs/hooks).
