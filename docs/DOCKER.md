# Ambiente de desenvolvimento

## Estado do repositório

O repositório tem o [esqueleto dos módulos](ARCHITECTURE.md#estrutura-do-repositório). O arquivo de Compose será criado com as primeiras aplicações. Atualize este guia nessa etapa com pré-requisitos, portas, comandos de subida, migrações, seed, testes e encerramento que tenham sido executados.

## Ambiente previsto

- Um ambiente local com PostgreSQL, os três serviços HTTP e o portal. Um capturador SMTP local permite demonstrar o recebimento do PDF com dados sintéticos.
- Servir a PWA por HTTPS ou localhost para testar o modo offline no navegador do dispositivo de campo.
- Para a apresentação, executar os serviços e o banco na VM da Univates, com ou sem contêineres conforme a disponibilidade. Verificar acesso HTTPS do portal e do cliente à VM e aplicar as mesmas migrações usadas no desenvolvimento.

Use configuração local para credenciais e mantenha no projeto apenas exemplos e dados de demonstração.
