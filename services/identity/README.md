# Serviço de identidade

API TypeScript/Fastify para autenticar registros profissionais já provisionados e emitir JWT para a PWA e o portal. A API não cria contas públicas.

## Configuração

Defina `IDENTITY_ADDR` (padrão `127.0.0.1:8083`), `IDENTITY_DATABASE_URL`, `IDENTITY_JWT_SECRET` (mínimo 32 bytes), `IDENTITY_JWT_ISSUER` e `IDENTITY_JWT_AUDIENCES=clinical-api,documents-api`. O segredo e o issuer precisam coincidir com as APIs clínica e de documentos.

```sh
npm ci
npm run migrate
npm run build
npm test
npm start
```

O script `migrate` aplica os arquivos SQL em ordem e registra as versões em `identity.schema_migrations`. Um lock transacional serializa a criação do schema e a aplicação das versões. Uma falha reverte a transação. O serviço usa um usuário PostgreSQL próprio com acesso ao schema `identity`.

## Provisionar profissional sintético

Configure temporariamente `IDENTITY_SEED_DISPLAY_NAME`, `IDENTITY_SEED_KIND` (`crm`, `coren` ou `rescuer`), `IDENTITY_SEED_ISSUER`, `IDENTITY_SEED_NUMBER`, `IDENTITY_SEED_PASSWORD` (de 12 a 256 caracteres) e `IDENTITY_SEED_ROLES` (`field` e/ou `portal`). Execute `npm run seed:demo` com um registro sintético novo. O script aplica a mesma normalização usada no login e guarda somente o hash scrypt com salt aleatório no PostgreSQL.

## Contrato de login

`POST /auth/login` recebe:

```json
{
  "kind": "rescuer",
  "issuer": "Univates",
  "number": "SOC-001",
  "password": "senha-sintetica",
  "deviceId": "278426b5-f183-4efc-bf3f-c7cc79d73012"
}
```

`deviceId` é necessário para o papel `field`. O cliente cria um UUID estável por instalação e o persiste no dispositivo. O portal pode omitir o campo.

Login válido responde `{ "accessToken": "…", "expiresIn": 28800, "displayName": "…", "professionalId": "…" }`. Sem `deviceId`, uma conta com papel `portal` recebe escopos do portal; com `deviceId`, uma conta com papel `field` recebe escopos de campo. Registro incorreto ou conta inativa responde `401 invalid_credentials`; entrada malformada responde `400 invalid_request`; conta sem papel aceito responde `403 access_denied`. Os logs guardam instante, IP, ID profissional autenticado, método, rota, status e duração, sem salvar corpo, senha ou JWT.
