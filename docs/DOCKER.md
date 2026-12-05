# Ambiente de desenvolvimento

## Estado do repositório

A [PWA de campo](../apps/field/) já pode ser executada localmente para o cadastro provisório. O ambiente integrado da [arquitetura](ARCHITECTURE.md#estrutura-do-repositório) será configurado à medida que os serviços e o portal entrarem no fluxo.

## PWA no emulador Android

Use Node.js 24, npm, um emulador iniciado no Android Studio e o `adb` do SDK. No diretório `apps/field`, instale as dependências, gere o build e sirva-o em loopback:

```sh
npm ci
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

Em outro terminal, encaminhe a porta para o emulador:

```sh
adb devices
adb reverse tcp:4173 tcp:4173
```

Abra `http://127.0.0.1:4173/` no Chrome do emulador com conexão e aguarde a preparação do modo offline. Para testar, coloque o navegador em modo offline, salve um cadastro sintético e recarregue a tela. O cadastro deve aparecer em **Cadastros locais** com o envio pendente. Ao terminar, interrompa o servidor e remova o encaminhamento com `adb reverse --remove tcp:4173`. Se houver mais de um dispositivo, use `adb -s <serial>` nos comandos de encaminhamento.

## Ambiente previsto

- Um ambiente local com PostgreSQL, os três serviços HTTP e o portal. Um capturador SMTP local permite demonstrar o recebimento do PDF com dados sintéticos.
- Servir a PWA em uma origem própria por HTTPS na VM. O service worker controla a raiz dessa origem. No emulador local, usar `localhost`.
- Executar a solução na VM da Univates para a apresentação. O enunciado torna a VM obrigatória e deixa o uso de contêineres a critério da equipe. Verificar o acesso ao portal e à PWA no tablet Android por HTTPS e aplicar as mesmas migrações usadas no desenvolvimento.

Use configuração local para credenciais e mantenha no projeto apenas exemplos e dados de demonstração.

## Capturador SMTP de desenvolvimento

O serviço de documentos envia somente para um SMTP local. Inicie o Mailpit:

```sh
docker compose -f deploy/mailpit.compose.yml up -d
```

Configure `DOCUMENTS_SMTP_HOST=localhost` e `DOCUMENTS_SMTP_PORT=1025`. Abra `http://127.0.0.1:8025` para revisar mensagens e anexos sintéticos. As portas são vinculadas a loopback. Encerre com `docker compose -f deploy/mailpit.compose.yml down`. Sem Docker, a suíte Python valida o protocolo SMTP com um servidor capturador efêmero local; essa prova não substitui a inspeção da caixa Mailpit.
