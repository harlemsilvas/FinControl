# Avisos por WhatsApp — templates e ativação

O WhatsApp leva só o **resumo** do aviso (a Meta limita o corpo e não aceita quebra de linha nas variáveis); o detalhe
segue por e-mail. O envio passa pelo gateway `whatsapp-saas` (`POST /api/admin/empresas/:id/templates/send`).

> **Estado:** o canal vem **desligado** (`NOTIFICATIONS_WHATSAPP_ENABLED=false`). O gateway ainda está em sandbox; o envio
> real exige número definitivo e os dois templates abaixo **aprovados**. Mensagem iniciada por nós é cobrada por
> mensagem pela Meta (confira a tabela de preços vigente).

## 1. Templates a criar na Meta (categoria *Utility*, idioma `pt_BR`)

As variáveis são preenchidas nesta ordem (`{{1}}`...`{{5}}`). Nenhuma variável fica no início nem no fim do corpo.

### `fincontrol_vencimentos_dia` (aviso diário)

```
Olá, {{1}}! Vencimentos de {{2}} no FinControl: {{3}}, total {{4}}. Vencidas em aberto: {{5}}. Mais detalhes no FinControl.
```

Exemplos de variáveis (a Meta pede amostras): `Ana` · `28/12/2026` · `3 contas` · `R$ 1.234,56` · `2 contas (R$ 300,00)`

### `fincontrol_resumo_semana` (resumo de segunda-feira)

```
Olá, {{1}}! Resumo da semana {{2}} no FinControl: {{3}} a vencer, total {{4}}. Vencidas em aberto: {{5}}. Mais detalhes no FinControl.
```

Exemplos: `Ana` · `28/12/2026 a 03/01/2027` · `12 contas` · `R$ 18.900,00` · `nenhuma`

Valores possíveis das variáveis: `{{3}}` = `nenhuma conta`, `1 conta` ou `N contas`; `{{5}}` = `nenhuma` ou `N contas (R$ X)`; `{{2}}` na sexta
cobre sábado e domingo (`25/12/2026 a 27/12/2026`). Se mudar o texto de um template, mantenha a ordem das cinco variáveis
ou ajuste `whatsappDailyVariables`/`whatsappWeeklyVariables` em `digest-renderer.ts`.

## 2. Configuração na VPS (`/opt/fincontrol/shared/.env`)

Nunca cole a chave em conversa, commit ou log. Edite o arquivo direto na VPS (faça backup antes):

```
NOTIFICATIONS_ENABLED=true
NOTIFICATIONS_WHATSAPP_ENABLED=true
WHATSAPP_GATEWAY_URL=https://bot.hrmmotos.com.br        # ou http://127.0.0.1:<porta> se estiver na mesma VPS
WHATSAPP_GATEWAY_API_KEY=<chave da empresa no whatsapp-saas, permissão write>
WHATSAPP_GATEWAY_COMPANY_ID=<id da empresa no whatsapp-saas>
WHATSAPP_TEMPLATE_DAILY=fincontrol_vencimentos_dia
WHATSAPP_TEMPLATE_WEEKLY=fincontrol_resumo_semana
```

Depois reinicie a API (`sudo -u fincontrol env PM2_HOME=/opt/fincontrol/.pm2 pm2 restart fincontrol-api --update-env`) e confira
`/health/ready`. Se faltar variável, a API **não sobe** e o log aponta qual (reverta `NOTIFICATIONS_WHATSAPP_ENABLED=false`).

A chave é por empresa no `whatsapp-saas` (permissão `write`); uma chave de outra empresa recebe 403. Use uma empresa/número
**dedicados** aos avisos: quem responder ao aviso cai no fluxo do bot/atendimento daquela empresa.

## 3. Validação (nesta ordem)

1. Em **Avisos de vencimento**, cadastre o destinatário com o WhatsApp (DDD + número; o `55` é acrescentado) e marque o aviso.
2. **Pré-visualizar**: o bloco verde mostra o modelo e as 5 variáveis. Confira com o texto aprovado na Meta.
3. **Enviar agora**: a mensagem "aceito para envio por WhatsApp" significa **aceito pelo gateway**, não entregue. Confirme no telefone
   e, no painel do `whatsapp-saas`, o estado da outbox (`sent`/`delivered`/`dead`).
4. Falha comum: `respondeu 400` com texto do gateway (variável vazia, empresa sem token) ou `dead` (template não aprovado/inexistente,
   número de parâmetros diferente do template).
5. Banco: `integracoes.notification_dispatches` guarda um registro por destinatário/tipo/**canal**/data
   (`channel = 'WHATSAPP'`), com `provider_message_id = gateway-outbox:<id>`.

## 4. Comportamento

- Sai junto do aviso diário (seg-sex, a partir de 07:30) e do resumo de segunda, para quem tem WhatsApp e marcou o aviso.
- Canais independentes: falha do WhatsApp não impede o e-mail, e vice-versa; cada um tem o próprio registro e a própria retentativa (`FAILED`).
- Reenvio automático repete a `Idempotency-Key` (`fincontrol:<tipo>:<id do destinatário>:<data>`): o gateway não duplica.
  "Enviar agora" usa chave nova a cada clique. Se uma repetição da mesma chave encontrar o envio original já `dead` no gateway, ela
  falha (não conta como enviado).
- **`SENT` no canal WhatsApp significa "aceito pelo gateway", não "entregue".** No fluxo normal o gateway responde `202 pending`, o
  FinControl grava `SENT` e a Meta pode recusar depois (por exemplo, template não aprovado). O registro **continua `SENT`**. Por isso, na
  primeira ativação e sempre que trocar um template, confira a entrega na outbox do `whatsapp-saas` (`sent`/`delivered`/`dead`) e no
  telefone; não confie só no painel do FinControl.
- Ao ligar o canal, **todo destinatário ativo que já tem WhatsApp cadastrado** e o aviso marcado passa a receber. Revise a lista antes.
- "Enviar agora" dispara **os dois canais** com chave nova: repetir o clique porque o e-mail falhou manda outro WhatsApp (cobrado pela Meta).
- Ordem para ligar em produção: (1) merge e deploy do PR do `whatsapp-saas` com o endpoint; (2) número definitivo e empresa dedicada;
  (3) os dois templates aprovados; (4) variáveis no `.env` da VPS e reinício; (5) validação do item 3.
