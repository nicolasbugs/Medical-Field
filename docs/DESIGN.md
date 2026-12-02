# Design system

## Paleta e tipografia propostas

| Token | Cor | Aplicação |
| --- | --- | --- |
| Fundo | `#F4F7FA` | Área de trabalho |
| Superfície | `#FFFFFF` | Formulários, painéis e tabelas |
| Texto | `#13243A` | Texto principal |
| Texto secundário | `#42546B` | Informação de apoio |
| Ação e foco | `#075985` | Ação principal com texto branco, links e foco |
| Confirmação | `#166534` | Mensagem de sucesso sobre fundo branco |
| Atenção | `#854D0E` | Pendência ou modo offline sobre fundo branco |
| Erro | `#991B1B` | Mensagem de erro sobre fundo branco |

Use fonte do sistema para manter a leitura disponível offline. Adote 16 px no corpo da interface web, 14 px em informações auxiliares e títulos entre 20 e 28 px. Preserve o zoom e o redimensionamento de texto.

## Componentes

- **Formulário de campo.** Campos e unidades visíveis, rótulos persistentes e erros próximos ao campo. No celular, organize em coluna e coloque a ação principal ao alcance.
- **Indicador de gravação e rede.** Use texto como “Salvo no dispositivo”, “Aguardando sincronização”, “Sincronizado” e “Conflito”. O estado de rede permanece visível junto do simulador.
- **Lista e tabela.** Permita leitura no celular e no desktop. Identifique cabeçalhos e apresente estados vazio, carregando e erro com texto.
- **Ações críticas.** Dê nomes específicos à ação e mostre o recurso afetado. Preserve foco de teclado e anuncie mudanças de estado a leitores de tela.

Busque contraste AA de pelo menos 4,5:1 para texto normal e 3:1 para texto grande, indicadores de foco e limites necessários de controles. Valide os pares e estados na interface implementada. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)
