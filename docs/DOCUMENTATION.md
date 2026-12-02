# Documentação de software

## Sumário

- [Requisitos e casos de uso planejados](#requisitos-e-casos-de-uso-planejados)
- [Diagramas dos casos de uso e sequências](DIAGRAMS/PLANNED-USE-CASES.md)
- [Regras de negócio](#regras-de-negócio-propostas)
- [Modelo de dados](DATA-MODEL.md)
- [Contratos HTTP](#contratos-http-propostos)
- [Roteiro de verificação](#roteiro-de-verificação)
- [Critérios de apresentação](#critérios-de-apresentação)

## Requisitos e casos de uso planejados

| ID | Requisito | Atores e critério de aceite |
| --- | --- | --- |
| RF-01 | Autenticação | Profissional entra com credencial associada a CRM, COREN ou identificador de socorrista. Acesso sem credenciais válidas é recusado nas rotas protegidas. |
| RF-02 | Consulta administrativa | Profissional autorizado lista cadastros de apoio, prontuários e atendimentos no portal. |
| RF-03 | Ocorrência de campo | Socorrista cria pessoa e prontuário e registra atendimento, sinais vitais, Glasgow, triagem e medicamentos com ou sem rede. |
| RF-04 | Sincronização | Socorrista recebe cadastros de apoio e envia ocorrências. O portal só exibe resultados confirmados. Repetir o envio preserva um único registro. |
| RF-05 | PDF | Profissional autorizado baixa a ficha correspondente ao atendimento. |
| RF-06 | Envio da ficha | Profissional autorizado confirma um destinatário e verifica o PDF em anexo no ambiente de e-mail de testes. |
| RF-07 | Simulador de rede | Socorrista alterna online e offline. A interface indica o estado e as operações ainda pendentes. |
| RNF-01 | Arquitetura e implantação | Três microsserviços em linguagens distintas, banco central e banco embarcado. A solução deve ser demonstrável na VM da Univates. |
| RNF-02 | Auditoria HTTP | Toda API registra data e hora, IP, profissional quando identificado, método, rota, código HTTP e duração em ms. |
| RNF-03 | Contrato HTTP | Rotas e exemplos verificáveis em Postman, Insomnia ou cliente equivalente. |

O [catálogo planejado](DIAGRAMS/PLANNED-USE-CASES.md) detalha ator, precondições, fluxo principal e exceções para os sete requisitos funcionais, com [sequências Mermaid](DIAGRAMS/SEQUENCE.md).

```mermaid
flowchart LR
    responder(("Socorrista"))
    operator(("Operador do portal"))
    recipient(("Paciente ou familiar"))
    subgraph system["Medical-Field"]
        login(["UC-01 · Autenticar profissional"])
        consult(["UC-02 · Consultar registros"])
        register(["UC-03 · Registrar ocorrência"])
        sync(["UC-04 · Sincronizar dados"])
        download(["UC-05 · Baixar ficha em PDF"])
        send(["UC-06 · Enviar ficha por e-mail"])
        simulate(["UC-07 · Simular conectividade"])
    end
    responder --- login
    responder --- register
    responder --- sync
    responder --- simulate
    operator --- login
    operator --- consult
    operator --- download
    operator --- send
    send --- recipient
```

## Regras de negócio propostas

- Cada atendimento pertence a um prontuário, que referencia uma pessoa. IDs locais permanecem estáveis na sincronização.
- O registro de uma medicação administrada inclui medicamento, quantidade, unidade, via, instante e profissional responsável. A ficha registra o protocolo de triagem e a classificação informada.
- Um cadastro de apoio recebido do servidor mantém sua identidade. Uma mudança de catálogo preserva o histórico dos atendimentos já registrados.
- A revisão de um registro e o identificador da operação permitem distinguir um reenvio de uma edição concorrente. Conflitos clínicos preservam versões e autoria para revisão.
- A ficha só pode ser exportada e enviada por profissional autorizado. A auditoria distingue solicitação, resultado e envio, sem expor a ficha nos logs HTTP.

## Modelo de dados

O [modelo de dados central e local](DATA-MODEL.md) define as relações clínicas, as tabelas e chaves do PostgreSQL, os stores do IndexedDB e o contrato de sincronização.

## Contratos HTTP propostos

Os caminhos são propostas a validar com o primeiro fluxo. O login recebe credenciais do profissional. As demais rotas exigem token e autorização sobre a operação e o recurso.

| Serviço | Método e rota | Resultado |
| --- | --- | --- |
| Identidade | `POST /auth/login` | Sessão autenticada |
| Clínico | `GET /medicamentos` | Catálogo de apoio |
| Clínico | `GET /referencias-clinicas` | Versões publicadas dos protocolos de apoio disponíveis ao cliente |
| Clínico | `GET /prontuarios`, `GET /prontuarios/{id}`, `GET /prontuarios/{id}/atendimentos` | Consultas autorizadas no portal |
| Clínico | `POST /sync/operations` | Resultado por operação, com confirmação, conflito ou rejeição |
| Clínico | `GET /sync/changes?cursor=...` | Página de mudanças do servidor e próximo cursor |
| Clínico | `POST /audit/offline-events` | Recebimento idempotente de eventos locais |
| Documentos | `GET /atendimentos/{id}/ficha.pdf?version=...` | Ficha da revisão solicitada com conteúdo `application/pdf` |
| Documentos | `POST /atendimentos/{id}/envios` | Solicitação de envio com destinatário, revisão da ficha e chave de idempotência |

O contrato de sincronização deve contemplar a criação offline de pessoa, prontuário e atendimento. Exemplos de payload e códigos de resposta entram com a implementação da primeira fatia.

## Roteiro de verificação

1. Autenticar no portal e conferir as listas. Autenticar no cliente e receber o catálogo inicial.
2. Registrar um atendimento online, sincronizar e consultar no portal. Inserir medicamento sintético no banco conforme o roteiro da disciplina e confirmar que aparece após nova leitura do cliente.
3. Simular offline, criar a cadeia pessoa → prontuário → atendimento e reabrir o cliente. Conferir que os registros locais continuam disponíveis e que a ocorrência ainda está ausente no portal.
4. Voltar ao modo online, enviar o lote duas vezes e confirmar um único atendimento. Simular uma edição concorrente e verificar que o conflito preserva as versões.
5. Baixar a ficha em PDF, enviá-la para a caixa de testes e conferir o anexo. Verificar no cliente HTTP as rotas protegidas e os logs em cada serviço.

Os diagramas dos fluxos exercitados serão inscritos no [catálogo de casos de uso](DIAGRAMS/USE-CASE.md).

## Critérios de apresentação

Cada item precisa de evidência executada. Registre o fluxo, o comando ou teste e o resultado observado.

- [ ] Apresentar a arquitetura em três camadas e demonstrar três APIs autônomas em TypeScript, Go e Python na VM da Univates.
- [ ] Apresentar os modelos de dados central e local e validar as rotas em um cliente HTTP com exemplos reais.
- [ ] Autenticar no portal e no cliente, verificar autorização das rotas e comprovar os campos obrigatórios do log HTTP em cada API.
- [ ] Consultar cadastros de apoio, prontuários e atendimentos no portal. Atualizar o catálogo de medicamentos e confirmar a mudança no cliente.
- [ ] Registrar atendimento online. Depois, simular rede offline, criar pessoa → prontuário → atendimento, reabrir o cliente e conferir que o registro ainda está ausente no portal.
- [ ] Restabelecer a rede, confirmar a ocorrência no portal e demonstrar reenvio idempotente e conflito rastreável.
- [ ] Baixar a ficha em PDF e verificar o recebimento do e-mail com o anexo.
- [ ] Demonstrar os [seis padrões de projeto](ARCHITECTURE.md#padrões-de-projeto) com caminhos de código e evidências executadas.
- [ ] Registrar cada fluxo entregue no [catálogo de casos de uso](DIAGRAMS/USE-CASE.md).
