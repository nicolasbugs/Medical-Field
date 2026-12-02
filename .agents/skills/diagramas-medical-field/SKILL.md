---
name: diagramas-medical-field
description: Documenta fluxos entregues do Medical-Field no catálogo de casos de uso Mermaid e mantém o índice sincronizado.
---

# Documentar um caso de uso

1. Confira qual fluxo foi exercitado e a versão correspondente em `docs/DOCUMENTATION.md`. Cenários planejados ficam nos requisitos.
2. Use o próximo `UC-NN` disponível ou atualize o ID existente. Registre uma linha na tabela de `docs/DIAGRAMS/USE-CASE.md` e use o título `## UC-NN · Nome do fluxo`.
3. Inclua ator, precondições, resultado, caminho principal e exceções verificadas. Use Mermaid para representar as interações. Se o fluxo incluir sincronização, mostre o efeito local e a confirmação ou falha remota.
4. Rode `node scripts/check-delivery.mjs` e confira as seções que foram alteradas.
