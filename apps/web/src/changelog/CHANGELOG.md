# Histórico de atualizações

Fonte única da tela "Histórico de atualizações" e da versão exibida no rodapé do sistema.
Versionamento semântico: funcionalidade nova sobe o segundo número (0.X.0); correção sobe o terceiro (0.0.X).
A cada release: subir a versão nos três `package.json` (raiz, `apps/api`, `apps/web`) e registrar a entrada aqui,
no mesmo PR, antes do deploy. A linha `Release:` (SHA curto do deploy) é preenchida depois do deploy.

## [0.7.0] — 2026-12-28
Release: _(preencher após o deploy)_

### Adicionado
- Avisos de vencimento por WhatsApp (canal opcional, desligado por padrão): o aviso diário e o resumo semanal passam a sair também por WhatsApp para quem tem número cadastrado, com um resumo curto (quantidade de contas, total e vencidas em aberto); o detalhe continua no e-mail. O envio usa o gateway `whatsapp-saas` e um modelo aprovado na Meta.
- Tela "Avisos de vencimento": a pré-visualização mostra o modelo e as variáveis do WhatsApp, o resultado do "Enviar agora" informa cada canal separadamente, e as ações aparecem também para quem só tem WhatsApp.

## [0.6.0] — 2026-12-25
Release: `7759e442f47c`

### Adicionado
- Resumo semanal por e-mail: toda segunda-feira (a partir das 07:30, junto do aviso diário, em e-mail separado) os destinatários que marcarem "Receber o resumo semanal" recebem os vencimentos da semana (segunda a domingo) por dia e por fornecedor, mais o resumo das contas vencidas em aberto.
- Tela "Avisos de vencimento": opção de resumo semanal no cadastro do destinatário e botões "Prévia semanal" e "Enviar semanal" para testar sem esperar a segunda.

## [0.5.1] — 2026-12-25
Release: `fb5d235c51c8`

### Alterado
- Deploy: ao terminar com sucesso, a VPS remove automaticamente releases antigas (API e site), mantendo as 6 mais recentes, a atual e a anterior para rollback. Evita que o disco encha a cada deploy. Não altera funcionalidades do sistema.

## [0.5.0] — 2026-12-25
Release: `33fb28b67c6d`

### Adicionado
- Avisos de vencimento por e-mail: toda manhã útil (a partir das 07:30) os destinatários recebem os vencimentos do dia e o resumo das contas vencidas em aberto; na sexta o aviso inclui sábado e domingo.
- Tela "Avisos de vencimento" (Configurações): cadastro de destinatários por empresa, pré-visualização do aviso e envio manual de teste.

## [0.4.1] — 2026-12-25
Release: `cb3ecb894d51`

### Corrigido
- Cadastro de fornecedor: o campo Logradouro deixa de aparecer como obrigatório (nunca foi exigido ao salvar).

## [0.4.0] — 2026-12-25
Release: `9543332c1ca0`

### Adicionado
- Tela "Histórico de atualizações", acessível pela versão no rodapé do menu.
- Versão do sistema passa a ser atualizada a cada release (antes ficava sempre em 0.1.0).

### Segurança
- Atualização do leitor de XML de NF-e/DFe (fast-xml-parser 5) e da biblioteca de planilhas (correção do unzipper).

## [0.3.1] — 2026-12-25
Release: `256fefe07a23`

### Segurança
- Atualização de dependências da API e da tela (vite, zod, react-router, axios, fastify, nodemailer e outras): 31 alertas viraram 7.

## [0.3.0] — 2026-12-25
Release: `b51ec4dff361`

### Alterado
- Agenda: todas as contas do dia aparecem direto na grade, sem o botão "+N contas" e sem o painel lateral.

## [0.2.1] — 2026-12-22
Release: `c1f5ef67ebaf`

### Corrigido
- Estorno de baixa: a movimentação do banco passa a ter a data da baixa original. Antes, refazer a baixa na data original dava "Saldo insuficiente". Vale só para novos estornos.

## [0.2.0] — 2026-12-22
Release: `5e5010f41726`

### Adicionado
- Nova Conta a Pagar: busca do fornecedor por digitação.
- Nova Conta a Pagar: cadastro rápido de fornecedor na própria tela (para quem tem permissão de cadastros).
- Resumo das parcelas no formato "12 × R$ 5,00".

### Corrigido
- Data de hoje calculada no fuso de São Paulo (web e API), sem virar o dia às 21h.

## [0.1.0] — 2026-10-31
Release: `0ace2b65a1b1`

### Adicionado
- Contas a pagar com abas Contas e Cancelados; cancelamento atualiza Agenda e resumos.
- Importação de XML, recorrências, baixas, estornos, relatórios e Agenda.
- Conector DFe (a partir de 01/11/2026, release `aa3bf7236dbb`).

Versão base: reúne tudo o que foi publicado antes do versionamento por release.
