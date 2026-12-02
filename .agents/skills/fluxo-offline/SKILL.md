---
name: fluxo-offline
description: Implementa ou valida os fluxos do cliente de campo do Medical-Field que gravam dados offline, do cadastro de referência à sincronização.
---

# Entregar um fluxo offline

1. Leia `docs/ARCHITECTURE.md`, `docs/DOCUMENTATION.md` e as convenções em `AGENTS.md`. Delimite o caso de uso e os estados que a interface precisa mostrar.
2. Mantenha interface, validação, persistência e transporte em suas responsabilidades. Salve o registro e a operação na mesma transação local. Gere UUIDs no dispositivo e mantenha o ID da operação estável.
3. Ao tocar na sincronização, exercite perda de resposta, reenvio idempotente, conflito de versão e retomada após autenticação. Só confirme a operação após o processamento no servidor. Preserve as pendências depois de reiniciar.
4. Use dados sintéticos. Exercite a interface no alvo e, quando a API estiver envolvida, confirme o resultado no servidor. Cubra com teste de regressão o comportamento novo que o conjunto existente não capturar.
5. Atualize `docs/DIAGRAMS/USE-CASE.md` com o fluxo demonstrado, suas exceções e evidência reproduzível.
