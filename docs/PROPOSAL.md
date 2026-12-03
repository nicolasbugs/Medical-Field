# Proposta do Medical-Field

Equipes de resgate precisam registrar o atendimento no local da ocorrência, onde a conexão pode cair a qualquer momento. A emergência hospitalar precisa receber a ficha na transferência da pessoa atendida.

O Medical-Field oferece uma PWA para tablets Android que grava os dados primeiro no dispositivo e sincroniza quando a conexão retorna. Cada unidade móvel usa um tablet compartilhado entre turnos. Um portal administrativo permite que profissionais autenticados consultem prontuários, atendimentos e cadastros de apoio. A ficha de atendimento pode ser baixada em PDF e enviada como anexo ao destinatário autorizado.

## Etapas

1. Fechar com a equipe a estrutura, os modelos local e central e os contratos mínimos de autenticação e sincronização. [Arquitetura](ARCHITECTURE.md) · [Modelo de dados](DATA-MODEL.md)
2. Usar o cadastro de pessoas como primeiro fluxo de referência. Demonstrar criação, consulta e edição offline, persistência após reabrir a PWA e reenvio sem duplicação.
3. Encadear pessoa, prontuário e atendimento. Registrar sinais vitais, Glasgow, protocolo de triagem escolhido entre Manchester e START, classificação informada e medicamentos administrados. Permitir iniciar a ficha com identificação provisória, consultar o atendimento confirmado no portal e completar a identificação pelo tablet ou portal.
4. Gerar o PDF, demonstrar o e-mail com anexo em uma caixa de teste e validar o roteiro completo na VM da Univates.

## Demonstração

O [roteiro de verificação](DOCUMENTATION.md#roteiro-de-verificação) segue os 17 passos do enunciado da disciplina. Na demonstração offline, autenticar antes de alternar o simulador e conferir que a ocorrência só aparece no portal após a sincronização.
