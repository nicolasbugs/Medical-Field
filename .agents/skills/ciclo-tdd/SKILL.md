---
name: ciclo-tdd
description: Aplica o ciclo obrigatório RED e GREEN e verifica a suíte completa em alterações de código do Medical-Field.
---

# Testar antes de implementar

1. Quando houver autorização para implementar, descreva o comportamento observável e o menor teste unitário que o diferencia do comportamento atual. Exercite a interface pública do caso de uso ou da unidade. Use dados sintéticos.
2. Escreva o teste primeiro. Execute-o sozinho e registre o comando e a asserção que falhou. Corrija erros de compilação, configuração ou dados de teste antes de tratar a execução como RED.
3. Faça a mudança mínima para passar. Execute o mesmo teste e registre GREEN. Refatore se necessário e repita.
4. Execute `node scripts/check-tests.mjs` para rodar todas as suítes cadastradas. Termine com todas verdes. Complete com integração ou teste no navegador quando o fluxo atravessar essas fronteiras.
5. Entregue ao agente `qualidade` o teste alterado, o comando e o motivo do RED, o resultado do GREEN e o resultado da suíte completa. Preserve as expectativas válidas e mantenha os testes habilitados.

Cada módulo novo cadastra seu comando de suíte completa em `scripts/test-suites.json`. A verificação local usa o padrão de nomes de testes do módulo e exige testes no mesmo módulo da mudança.
