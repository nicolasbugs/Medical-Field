# Diagramas de casos de uso planejados

Cada caso tem requisito, atores, resultado esperado, exceções e um diagrama Mermaid. As sequências mostram as mensagens entre as partes. Depois de demonstrar um fluxo, registre a evidência sob o mesmo ID no [catálogo de entregues](USE-CASE.md).

| ID | Caso de uso | Requisitos | Sequência |
| --- | --- | --- | --- |
| UC-01 | [Autenticar profissional](#uc-01--autenticar-profissional) | RF-01 | [SEQ-01](SEQUENCE.md#seq-01--autenticar-profissional) |
| UC-02 | [Consultar registros no portal](#uc-02--consultar-registros-no-portal) | RF-02 | [SEQ-02](SEQUENCE.md#seq-02--consultar-registros-no-portal) |
| UC-03 | [Registrar ocorrência de campo](#uc-03--registrar-ocorrência-de-campo) | RF-03 | [SEQ-03](SEQUENCE.md#seq-03--registrar-ocorrência-de-campo) |
| UC-04 | [Sincronizar dados de campo](#uc-04--sincronizar-dados-de-campo) | RF-04 | [SEQ-04](SEQUENCE.md#seq-04--sincronizar-dados-de-campo) |
| UC-05 | [Baixar ficha em PDF](#uc-05--baixar-ficha-em-pdf) | RF-05 | [SEQ-05](SEQUENCE.md#seq-05--baixar-ficha-em-pdf) |
| UC-06 | [Enviar ficha por e-mail](#uc-06--enviar-ficha-por-e-mail) | RF-06 | [SEQ-06](SEQUENCE.md#seq-06--enviar-ficha-por-e-mail) |
| UC-07 | [Simular conectividade](#uc-07--simular-conectividade) | RF-07 | [SEQ-07](SEQUENCE.md#seq-07--simular-conectividade) |

## UC-01 · Autenticar profissional

```mermaid
flowchart LR
    responder(("Socorrista"))
    operator(("Operador do portal"))
    subgraph identity["Medical-Field · identidade"]
        login(["Entrar com credencial profissional"])
        validate(["Validar credencial e situação"])
        issue(["Emitir sessão"])
    end
    responder --- login
    operator --- login
    login -. include .-> validate
    validate -->|credencial válida e conta ativa| issue
```

- **Precondição.** Conexão disponível e credencial vinculada a CRM, COREN ou ID de socorrista.
- **Fluxo principal.** O profissional envia a credencial. O serviço valida a conta, registra a tentativa e emite a sessão. A interface abre as funções autorizadas.
- **Exceções.** Credencial inválida ou conta inativa impedem o acesso. Sem rede, o primeiro login aguarda conexão.

## UC-02 · Consultar registros no portal

```mermaid
flowchart LR
    operator(("Operador do portal"))
    subgraph portal["Medical-Field · portal administrativo"]
        records(["Listar prontuários"])
        encounters(["Consultar atendimentos"])
        catalogs(["Consultar cadastros de apoio"])
        scope(["Verificar autorização"])
    end
    operator --- records
    operator --- encounters
    operator --- catalogs
    records -. include .-> scope
    encounters -. include .-> scope
    catalogs -. include .-> scope
```

- **Precondição.** Sessão válida e permissão de consulta.
- **Fluxo principal.** O operador escolhe a lista e abre os registros autorizados que o servidor já confirmou.
- **Exceções.** Exibir estado vazio quando aplicável. Sessão vencida pede login e falta de permissão bloqueia a consulta.

## UC-03 · Registrar ocorrência de campo

```mermaid
flowchart LR
    responder(("Socorrista"))
    subgraph field["Medical-Field · cliente de campo"]
        register(["Registrar ocorrência"])
        person(["Selecionar ou criar pessoa"])
        record(["Selecionar ou criar prontuário"])
        details(["Registrar atendimento e observações clínicas"])
        save(["Salvar no dispositivo e colocar operações na fila"])
    end
    responder --- register
    register -. include .-> person
    register -. include .-> record
    register -. include .-> details
    register -. include .-> save
```

- **Precondição.** Cliente disponível e sessão de campo habilitada conforme a política de acesso local.
- **Fluxo principal.** O socorrista vincula pessoa e prontuário, registra a ocorrência, aferições, Glasgow, triagem e medicamentos administrados conforme o atendimento. O cliente confirma cada alteração após a transação local.
- **Exceções.** Identificação incompleta pode usar cadastro provisório. Uma falha de armazenamento mantém o rascunho visível e indica que ainda não foi salvo.

## UC-04 · Sincronizar dados de campo

```mermaid
flowchart LR
    responder(("Socorrista"))
    subgraph sync["Medical-Field · sincronização"]
        synchronize(["Sincronizar após reconexão ou solicitação"])
        push(["Enviar operações em ordem"])
        pull(["Receber alterações e catálogos"])
        receipt(["Reaproveitar resultado em reenvio"])
        resolve(["Aplicar a estratégia de conflito"])
        conflict(["Encaminhar conflito para revisão"])
    end
    responder --- synchronize
    synchronize -. include .-> push
    synchronize -. include .-> pull
    push -->|operação repetida| receipt
    push -->|revisão divergente| resolve
    resolve -->|mesclagem indisponível| conflict
```

- **Precondição.** Rede efetiva disponível e autorização para sincronizar.
- **Fluxo principal.** O cliente envia pendências em ordem, aplica as confirmações e recebe mudanças e catálogos. Medicamentos inseridos no banco podem aparecer no próximo recebimento do catálogo.
- **Exceções.** Perda de resposta mantém a operação com o mesmo ID. Uma revisão divergente aciona a estratégia de conflito. Se a mesclagem não for autorizada, o serviço preserva as versões e as operações dependentes aguardam. Sessão expirada mantém a fila para depois do login.

## UC-05 · Baixar ficha em PDF

```mermaid
flowchart LR
    operator(("Profissional autorizado"))
    subgraph documents["Medical-Field · documentos"]
        download(["Baixar ficha"])
        revision(["Carregar revisão confirmada"])
        render(["Gerar PDF"])
        audit(["Registrar resultado"])
    end
    operator --- download
    download -. include .-> revision
    download -. include .-> render
    download -. include .-> audit
```

- **Precondição.** Profissional autorizado e atendimento com revisão confirmada.
- **Fluxo principal.** O portal solicita a revisão selecionada. O serviço de documentos gera o PDF, registra o resultado e entrega o arquivo.
- **Exceções.** Revisão indisponível, acesso negado ou falha de geração resultam em mensagem de erro.

## UC-06 · Enviar ficha por e-mail

```mermaid
flowchart LR
    operator(("Profissional autorizado"))
    recipient(("Paciente ou familiar"))
    subgraph documents["Medical-Field · documentos"]
        send(["Solicitar envio da ficha"])
        confirm(["Confirmar destinatário e revisão"])
        render(["Gerar PDF da revisão"])
        attach(["Enviar anexo e registrar resultado"])
    end
    operator --- send
    send -. include .-> confirm
    send -. include .-> render
    send -. include .-> attach
    attach --- recipient
```

- **Precondição.** Permissão de envio, ficha confirmada e destinatário definido.
- **Fluxo principal.** O profissional confirma o endereço e a revisão. O serviço gera o PDF, envia como anexo e registra o resultado da tentativa.
- **Exceções.** Erro no endereço impede a solicitação. Se a resposta SMTP deixar o resultado ambíguo, registrar o estado desconhecido para revisão.

## UC-07 · Simular conectividade

```mermaid
flowchart LR
    responder(("Socorrista"))
    subgraph field["Medical-Field · cliente de campo"]
        change(["Alternar conectividade simulada"])
        offline(["Manter operação local com envio suspenso"])
        online(["Retomar sincronização se a rede estiver disponível"])
    end
    responder --- change
    change -->|offline| offline
    change -->|online| online
```

- **Precondição.** Cliente de campo aberto.
- **Fluxo principal.** O socorrista alterna para offline, confirma o estado e continua gravando localmente. Ao voltar a online, o coordenador inicia a sincronização quando houver rede e autorização.
- **Exceções.** Se a rede real ainda estiver indisponível, indicar o estado efetivo e preservar a fila.
