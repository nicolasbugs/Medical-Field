# Proposta do Medical-Field

Equipes de resgate precisam registrar o atendimento no local da ocorrência, onde a conexão pode cair a qualquer momento. A emergência hospitalar precisa receber a ficha na transferência da pessoa atendida.

O Medical-Field oferece um cliente de campo que grava os dados primeiro no dispositivo e sincroniza quando a conexão retorna. Um portal administrativo permite que profissionais autenticados consultem prontuários, atendimentos e cadastros de apoio. A ficha de atendimento pode ser baixada em PDF e enviada como anexo ao destinatário autorizado.

## Etapas

1. Fechar a plataforma do cliente e os contratos de dados, autenticação e sincronização. Registrar as decisões em [arquitetura](ARCHITECTURE.md).
2. Implementar o cadastro de pessoas como referência. Demonstrar criação, consulta e edição offline, reinício com dados preservados e reenvio sem duplicação. Definir quando arquivar um cadastro antes de expor essa ação.
3. Encadear pessoa, prontuário e atendimento. Incluir sinais vitais, Glasgow, registro de triagem Manchester ou START e administração de medicamentos. Expor a consulta no portal.
4. Gerar PDF, demonstrar e-mail em caixa de testes e validar a implantação na VM da Univates.

## Demonstração

Registrar uma ocorrência com o simulador em modo offline. Mostrar que ela ainda está ausente no portal. Reativar a conexão, sincronizar e abrir a ficha no portal. Repetir a sincronização e conferir que existe uma única ocorrência. Baixar o PDF e verificar o anexo recebido no ambiente de testes.
