# Validação dos avisos de vencimento na VPS

Roteiro para ligar e validar o aviso diário de vencimentos por e-mail (PR #26) em produção.
Cada passo diz **o que faz**, **o que esperar** e **o que fazer se der errado**.

Convenções:

- `$` = comando no terminal. Substitua `IP_DA_VPS` pelo IP da VPS.
- Nada aqui imprime senha, token ou chave. Não cole `.env`, senha SMTP nem tokens em conversas ou no Git.
- O aviso fica **desligado** (`NOTIFICATIONS_ENABLED=false`) até o passo 9. Antes disso, só se testa por envio manual.

## Visão geral

| Passo | O que faz | Altera algo? |
|---|---|---|
| 1 | Entrar na VPS | não |
| 2 | Conferir release e saúde da API | não |
| 3 | Conferir que a migration foi aplicada | não |
| 4 | Conferir a configuração de e-mail (sem mostrar senha) | não |
| 5 | Ajustar o `.env` (só se faltar algo) | **sim** (com backup) |
| 6 | Reiniciar a API | sim (reinício rápido) |
| 7 | Obter um token de acesso | não |
| 8 | Teste: cadastrar destinatário, pré-visualizar, enviar e conferir | sim (1 e-mail de teste) |
| 9 | Ligar o agendador | **sim** |
| 10 | Conferir o primeiro aviso agendado | não |
| 11 | Desligar / voltar atrás | sim |

## Antes de começar

1. O PR #26 precisa estar mergeado e o **deploy feito** (workflow "Deploy VPS Native"). O deploy aplica a migration
   `202612251800_integracoes_create_notifications.sql`.
2. Tenha à mão: o e-mail e a senha de um usuário **Master** (ou Gerente Financeiro) do FinControl e um e-mail
   de teste que você consiga abrir.

> **Desde a versão 0.5.0** os passos 7 e 8 (token e `curl`) podem ser feitos pela tela
> **Configurações → Avisos de vencimento**: cadastrar o destinatário, **Pré-visualizar** e **Enviar agora**.
> Os `curl` abaixo continuam válidos como alternativa técnica. O passo de ligar o agendador (9) segue na VPS;
> o script `docs/habilitar-avisos-vps.sh` faz esse passo com backup e reversão automática.

## 1. Entrar na VPS

```bash
ssh -i ~/.ssh/fincontrol_hostinger deploy@IP_DA_VPS
```

- Usuário: `deploy` (tem `sudo`). Chave: `~/.ssh/fincontrol_hostinger`.
- **Esperado:** prompt `deploy@...`.
- **Se pedir senha ou recusar:** a chave não está sendo usada. Confira o caminho da chave e o IP.

## 2. Conferir release e saúde da API

```bash
ls -t /opt/fincontrol/releases | head -3
readlink /opt/fincontrol/current
curl -fsS http://127.0.0.1:3102/health/ready; echo
```

- **Esperado:** o release mais recente é o do deploy do PR #26; `current` aponta para ele; o health responde `ok`/200.
- **Se o release for antigo:** o deploy ainda não foi feito. Pare aqui.

## 3. Conferir que a migration foi aplicada (somente leitura)

```bash
sudo docker exec fincontrol_postgres psql -U fincontrol_app -d fincontrol -c "\dt integracoes.notification*"
sudo docker exec fincontrol_postgres psql -U fincontrol_app -d fincontrol -tc "select code from administracao.permissions where code='NOTIFICATION_MANAGE'"
```

- **Esperado:** duas tabelas (`notification_dispatches`, `notification_recipients`) e a linha `NOTIFICATION_MANAGE`.
- **Se não aparecerem:** a migration não rodou. Não continue; veja o log do deploy no GitHub Actions.
- Docker exige `sudo` (o usuário `deploy` não está no grupo docker).

## 4. Conferir a configuração de e-mail (sem mostrar senha)

```bash
sudo grep -E '^(SMTP_ENABLED|SMTP_HOST|SMTP_PORT|SMTP_SECURE|SMTP_FROM_EMAIL|SMTP_FROM_NAME|NOTIFICATIONS_[A-Z_]+)=' /opt/fincontrol/shared/.env
```

Este comando **não** lista `SMTP_USER` nem `SMTP_PASSWORD`, de propósito.

O que precisa estar assim para o teste:

```
SMTP_ENABLED=true
SMTP_HOST=<servidor de e-mail>
SMTP_PORT=587            (ou o da sua conta)
SMTP_SECURE=false        (true só se a porta for 465)
SMTP_FROM_EMAIL=<remetente>
```

- **Se `SMTP_ENABLED=true` e o host/remetente estão preenchidos:** pule o passo 5 e vá ao passo 7.
- **Se `SMTP_ENABLED=false` ou faltar algo:** faça o passo 5.
- As variáveis `NOTIFICATIONS_*` podem nem aparecer ainda: sem elas valem os padrões
  (`NOTIFICATIONS_ENABLED=false`, `07:30`, janela de 4 horas).

## 5. Ajustar o `.env` (só se faltar algo)

Faça **backup antes** e preserve dono e permissões:

```bash
sudo cp -p /opt/fincontrol/shared/.env /opt/fincontrol/shared/.env.bak-$(date +%Y%m%d-%H%M%S)
sudo nano /opt/fincontrol/shared/.env
```

Regras do arquivo (ele é carregado por `source` e por `--env-file`):

- sem espaço em volta do `=`;
- sem `< >` nos valores;
- aspas só se o valor tiver caracteres especiais.

Acrescente/ajuste (mantendo `NOTIFICATIONS_ENABLED=false` por enquanto):

```
NOTIFICATIONS_ENABLED=false
NOTIFICATIONS_DAILY_TIME=07:30
NOTIFICATIONS_DAILY_WINDOW_HOURS=4
```

Confira o dono e as permissões (não devem mudar):

```bash
ls -l /opt/fincontrol/shared/.env /opt/fincontrol/shared/.env.bak-*
```

- **Se errar o arquivo:** restaure o backup:
  `sudo cp -p /opt/fincontrol/shared/.env.bak-AAAAMMDD-HHMMSS /opt/fincontrol/shared/.env`

## 6. Reiniciar a API (para ler o `.env`)

O PM2 roda como o usuário `fincontrol`. O `.env` é lido quando o processo inicia, então reinicie:

```bash
sudo -u fincontrol env PM2_HOME=/opt/fincontrol/.pm2 /usr/bin/pm2 restart fincontrol-api
sudo -u fincontrol env PM2_HOME=/opt/fincontrol/.pm2 /usr/bin/pm2 status
curl -fsS http://127.0.0.1:3102/health/ready; echo
```

- **Esperado:** `fincontrol-api` em `online` e health 200.
- **Se ficar em `errored` ou reiniciando:** veja o log (passo 12) e restaure o backup do `.env`.
  Uma configuração inválida (por exemplo `NOTIFICATIONS_ENABLED=true` com `SMTP_ENABLED=false`) impede a API de subir.

## 7. Obter um token de acesso

Digite a senha sem ela aparecer na tela nem ficar no histórico:

```bash
read -rp 'E-mail do Master: ' EMAIL
read -rsp 'Senha: ' SENHA; echo
TOKEN=$(curl -fsS -X POST http://127.0.0.1:3102/auth/login \
  -H 'Content-Type: application/json' \
  -d "$(EMAIL="$EMAIL" SENHA="$SENHA" python3 -c 'import json,os;print(json.dumps({"email":os.environ["EMAIL"],"password":os.environ["SENHA"]}))')" \
  | python3 -c 'import json,sys;print(json.load(sys.stdin)["accessToken"])')
unset SENHA
echo "token com ${#TOKEN} caracteres"
```

- **Esperado:** "token com NNN caracteres" (um número grande).
- O token vale ~15 minutos. Se passar disso, repita este passo.
- **Se der erro 401:** e-mail ou senha incorretos.

## 8. Teste manual (sem ligar o agendador)

### 8.1 Cadastrar um destinatário de teste

Use um e-mail que você consiga abrir. Sem `companyId`, recebe de **todas** as empresas.

```bash
curl -fsS -X POST http://127.0.0.1:3102/api/v1/notification-recipients \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"fullName":"Teste Aviso","email":"SEU_EMAIL_DE_TESTE@exemplo.com"}'; echo
```

Guarde o `id` da resposta:

```bash
RID=COLE_AQUI_O_ID_DA_RESPOSTA
```

- **Se der 403:** o usuário não tem a permissão `NOTIFICATION_MANAGE` (só Master e Gerente Financeiro têm).

### 8.2 Pré-visualizar (não envia nada)

```bash
curl -fsS "http://127.0.0.1:3102/api/v1/notifications/daily/preview?recipientId=$RID" \
  -H "Authorization: Bearer $TOKEN" | python3 -m json.tool
```

- **Esperado:** `subject`, `text` (o corpo do aviso), `itemsCount` e `overdueCount`.
- Confira se os vencimentos do dia e o resumo das vencidas batem com a Agenda do sistema.
- Para outra data: acrescente `&date=AAAA-MM-DD`.

### 8.3 Enviar de verdade (1 e-mail)

```bash
curl -fsS -X POST http://127.0.0.1:3102/api/v1/notifications/daily/send \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"recipientId\":\"$RID\"}"; echo
```

- **Esperado:** `{"sent":1,"skipped":0,"failed":0,"alreadySent":0}` e o e-mail na caixa (olhe também o spam).
- `skipped:1` = não havia vencimentos nem vencidas, então nada foi enviado (é correto).
- **`failed:1`:** o SMTP recusou. Veja o motivo no passo 8.4 e o log no passo 12.
- **Erro 409 `EMAIL_DISABLED`:** `SMTP_ENABLED` não está `true` (volte ao passo 5).
- O envio manual **sempre** reenvia, mesmo que o aviso do dia já tenha saído.

### 8.4 Conferir o registro do envio

```bash
sudo docker exec fincontrol_postgres psql -U fincontrol_app -d fincontrol -c \
 "select reference_date, status, items_count, total_amount, left(coalesce(error_message,''),80) erro, sent_at
  from integracoes.notification_dispatches order by created_at desc limit 5"
```

- **Esperado:** uma linha `SENT` com o número de itens e o total.

## 9. Ligar o agendador

Só depois de o e-mail de teste chegar corretamente.

```bash
sudo cp -p /opt/fincontrol/shared/.env /opt/fincontrol/shared/.env.bak-$(date +%Y%m%d-%H%M%S)
sudo sed -i 's/^NOTIFICATIONS_ENABLED=.*/NOTIFICATIONS_ENABLED=true/' /opt/fincontrol/shared/.env
sudo grep -E '^NOTIFICATIONS_' /opt/fincontrol/shared/.env
sudo -u fincontrol env PM2_HOME=/opt/fincontrol/.pm2 /usr/bin/pm2 restart fincontrol-api
curl -fsS http://127.0.0.1:3102/health/ready; echo
```

- Se a linha `NOTIFICATIONS_ENABLED` não existia, o `sed` não altera nada: acrescente com
  `echo 'NOTIFICATIONS_ENABLED=true' | sudo tee -a /opt/fincontrol/shared/.env`.
- **Importante:** a partir daqui, **todo destinatário ativo com e-mail** passa a receber o aviso nos dias úteis.
  Inclua os destinatários reais (passo 8.1, com `companyId` se for de uma empresa só) e **desative ou apague o de teste**
  (passo 11) se não quiser receber.
- Se você ligar **depois das 07:30**, o aviso do dia sai em até 5 minutos (dentro da janela de 4 horas, ou seja, até 11:30).
  Depois da janela, só no próximo dia útil.

## 10. Conferir o primeiro aviso agendado

No dia útil seguinte, depois das 07:30:

```bash
sudo docker exec fincontrol_postgres psql -U fincontrol_app -d fincontrol -c \
 "select r.full_name, d.reference_date, d.status, d.items_count, d.sent_at
  from integracoes.notification_dispatches d join integracoes.notification_recipients r on r.id=d.recipient_id
  where d.reference_date = (now() at time zone 'America/Sao_Paulo')::date order by r.full_name"
```

- **Esperado:** uma linha por destinatário, com `SENT` (ou `SKIPPED` se não havia nada a avisar).
- Um destinatário aparece no máximo **uma vez por dia**, mesmo que a API reinicie.
- Sábado e domingo não há aviso; na **sexta** o aviso inclui sábado e domingo.

## 11. Desligar ou voltar atrás

**Parar o agendador** (os destinatários e o histórico ficam guardados):

```bash
sudo sed -i 's/^NOTIFICATIONS_ENABLED=.*/NOTIFICATIONS_ENABLED=false/' /opt/fincontrol/shared/.env
sudo -u fincontrol env PM2_HOME=/opt/fincontrol/.pm2 /usr/bin/pm2 restart fincontrol-api
```

**Remover o destinatário de teste** (precisa de um token válido, passo 7):

```bash
curl -fsS -X DELETE "http://127.0.0.1:3102/api/v1/notification-recipients/$RID" -H "Authorization: Bearer $TOKEN" -w '%{http_code}\n'
```

- **Esperado:** `204`.

**Voltar a versão do sistema** (se a API não subir após o deploy):
`sudo /opt/fincontrol/bin/rollback <release_anterior>` (use `ls -t /opt/fincontrol/releases` para ver as releases).
O rollback **não** desfaz a migration: as tabelas novas ficam, e isso é inofensivo.

## 12. Ver o log da API

```bash
sudo -u fincontrol env PM2_HOME=/opt/fincontrol/.pm2 /usr/bin/pm2 logs fincontrol-api --lines 80 --nostream
```

Mensagens relevantes:

- `Avisos de vencimento processados` — rodada concluída (traz o resumo `sent/skipped/failed`).
- `Aviso de vencimento falhou` — um destinatário falhou; o motivo fica em `error_message` (passo 8.4).
- `Aviso enviado, mas o registro do envio falhou` — o e-mail saiu; o registro ficou `PENDING` (não será reenviado).
- O log nunca traz senha nem o corpo do e-mail.

## Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| API não sobe após ligar | `NOTIFICATIONS_ENABLED=true` com `SMTP_ENABLED=false` | Ligue o SMTP ou volte `NOTIFICATIONS_ENABLED=false`; reinicie |
| `failed` no envio | Servidor SMTP recusou (porta, TLS, credencial, remetente não autorizado) | Veja `error_message`; confira `SMTP_PORT`/`SMTP_SECURE`/`SMTP_FROM_EMAIL` |
| E-mail não chega, mas `SENT` | Caiu no spam ou o provedor bloqueou o remetente | Veja o spam; confira SPF/DKIM do domínio remetente |
| Aviso não saiu no horário | Era fim de semana, ou a API estava fora de 07:30 a 11:30 | Normal; use o envio manual (passo 8.3) |
| `alreadySent` no envio automático | O aviso do dia já foi enviado | Normal (proteção contra duplicidade) |
| 403 nas chamadas | Usuário sem `NOTIFICATION_MANAGE` | Use um Master ou Gerente Financeiro |

## Resumo semanal (v0.6.0)

- Sai **toda segunda-feira**, na mesma janela do aviso diário (a partir de `NOTIFICATIONS_DAILY_TIME`), em e-mail separado do diário.
  Não há variável nova: quem liga/desliga é `NOTIFICATIONS_ENABLED` e a marcação "Receber o resumo semanal" de cada destinatário.
- Cobre segunda a domingo, por dia e por fornecedor, mais as vencidas em aberto anteriores à segunda.
- Teste sem esperar a segunda: na tela **Avisos de vencimento**, marque o resumo semanal no destinatário e use
  **Prévia semanal** (não envia) e **Enviar semanal** (envia a semana atual; reenvio manual é permitido).
- Registro: `integracoes.notification_dispatches` com `notification_type = 'WEEKLY_SUMMARY'` e `reference_date` = a segunda da semana.
- Primeira segunda-feira em produção: conferir que chegaram dois e-mails (diário e semanal) para quem tem as duas marcações.

## Referências

- PR #26 — aviso diário por e-mail (backend).
- Variáveis: `.env.example` (seção "Avisos de vencimento").
- Acesso e caminhos da VPS: `docs/PHASE-15-HOSTINGER-VPS-RUNBOOK.md`.
