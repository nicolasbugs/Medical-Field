# Convenções do Medical-Field

## Onde procurar

| Quando a tarefa envolver | Consulte |
| --- | --- |
| Escopo, requisitos, regras de negócio, rotas ou itens que valem nota | [Proposta](docs/PROPOSAL.md) e [documentação de software](docs/DOCUMENTATION.md) |
| Local de um arquivo, fronteira entre aplicações ou padrão de projeto | [Estrutura do repositório](docs/ARCHITECTURE.md#estrutura-do-repositório) e [seis padrões](docs/ARCHITECTURE.md#padrões-de-projeto) |
| Tabelas, stores, migrações, versões, outbox e conflitos | [Modelo de dados](docs/DATA-MODEL.md) |
| Tela, componentes e contraste | [Design system](docs/DESIGN.md) |
| Ambiente local e VM | [Ambiente de desenvolvimento](docs/DOCKER.md) |
| Fluxo já demonstrado | [Catálogo de casos de uso](docs/DIAGRAMS/USE-CASE.md) |
| Escritor, Qualidade, RED/GREEN ou hooks | [Convenções do Codex](docs/CODEX.md) e [skill de TDD](.agents/skills/ciclo-tdd/SKILL.md) |

## Como trabalhar

- Use português do Brasil na interface e na documentação. Use inglês nos novos identificadores internos e preserve nomes já publicados nos contratos da API.
- Mantenha a implementação do produto em pausa até o usuário pedir explicitamente ao agente `escritor` para prosseguir. Antes do CRUD de referência, feche com a equipe a estrutura do sistema e o modelo de dados local e central.
- O `escritor` implementa. O `qualidade` revisa código e reporta achados, sem editar. Consulte os [papéis dos agentes](docs/CODEX.md).
- Cada implementação nova e cada correção começa com um teste unitário. Execute e registre RED pelo comportamento ausente ou incorreto, depois GREEN, refatoração se necessária e a suíte completa verde. Siga a skill `ciclo-tdd`.
- Preserve a capacidade de detecção dos testes existentes. É proibido pular ou focar testes para declarar aprovação, afrouxar asserções, encobrir erros ou desabilitar os hooks para aceitar uma mudança.
- Vincule a entrega aos [critérios de apresentação](docs/DOCUMENTATION.md#critérios-de-apresentação) e aos [padrões de projeto](docs/ARCHITECTURE.md#padrões-de-projeto) com evidência reproduzível.
- Organize cada fluxo por responsabilidade. A interface apresenta estado e envia intenções, os casos de uso aplicam regras e os repositórios encapsulam persistência e transporte.
- No cliente de campo, salve o registro e a operação de sincronização na mesma transação local. Mantenha o ID da operação durante as tentativas. Preserve alterações pendentes em falhas de rede ou sessão. Use a revisão do servidor para detectar concorrência.
- Versione migrações. Preserve bancos existentes e valide a atualização com dados de uma versão anterior. Use UTC em instantes nos contratos, com fuso explícito na exibição. Preserve datas civis, como nascimento, sem conversão de fuso.
- Use dados sintéticos em demonstrações e testes. Registre metadados de acesso e auditoria sem credenciais, corpo de ficha ou conteúdo clínico em logs HTTP.
- Comprove interfaces no navegador ou dispositivo alvo e contratos contra a resposta real da API. Para alterações offline, teste reinício sem conexão e repetição após queda de rede.
- Atualize o [catálogo de casos de uso](docs/DIAGRAMS/USE-CASE.md) ao entregar um fluxo. Preserve a distinção entre requisitos planejados e comportamento exercitado.
- Nomeie branches pelo trabalho que elas contêm, como `feat/cadastro-provisorio-offline` ou `docs/guia-de-campo`. O termo `codex` é vedado em qualquer posição do nome, inclusive com maiúsculas.
- Faça um commit por mudança. O assunto deve ficar sem a palavra `and` e a mensagem sem o trailer `Co-authored-by`. Se o assunto juntar duas mudanças, separe o staging e faça dois commits.
- Grave os arquivos de texto em UTF-8 e mantenha binários identificados pelo atributo `-text` no Git.
- Peça autorização explícita antes de atualizar a branch `main` local ou remota.
- Preserve as alterações de outras pessoas. Faça operações no GitHub dentro do escopo autorizado pelo usuário.

Consulte [automação do Codex](docs/CODEX.md) para os perfis, skills e verificações do repositório.
