# FinControl — Status atual

Atualizado em 28/12/2026 (seções Produção e Manutenção da VPS; demais seções de 31/10). Memória estrutural: [AI_CONTEXT.md](AI_CONTEXT.md).

## Produção

- Release `7759e442f47c` (25/12/2026), versão **0.6.0**, deploy `51874031332` (workflow Deploy VPS Native);
  sem migration nova. Resumo semanal por e-mail (PR #32): toda segunda-feira, a partir das 07:30 e em e-mail
  separado do aviso diário, quem marcou "Receber o resumo semanal" recebe os vencimentos de segunda a domingo por
  dia e por fornecedor, mais as vencidas em aberto. Tela "Avisos de vencimento" com opção semanal e botões
  "Prévia semanal"/"Enviar semanal". Primeiro envio automático: segunda 28/12/2026. Este foi o primeiro deploy com
  a retenção de releases ativa (mantém as 6 mais recentes + atual + anterior).
  Rollback: `sudo /opt/fincontrol/bin/rollback fb5d235c51c8` (release anterior).
- Release anterior `fb5d235c51c8` (25/12/2026), versão **0.5.1**, deploy `51811218862` (workflow Deploy VPS Native);
  sem migration nova. Retenção automática de releases no deploy (`deploy/vps/bin/prune-releases`, PR #30): ao fim
  de um deploy bem-sucedido remove releases antigas da API e do site, mantendo as 6 mais recentes, a atual e a
  anterior; falha na poda não derruba o deploy. Este deploy ainda rodou o script antigo; a primeira poda ocorre
  no deploy seguinte. Scripts de análise/limpeza da VPS em `manutencao/` (PR #29). Limpeza manual de releases
  levou o disco de 86% para 66%. Rollback: `sudo /opt/fincontrol/bin/rollback 33fb28b67c6d` (release anterior).
- Release anterior `33fb28b67c6d3f1ddb69a809a33622f5d03a9ba2` (25/12/2026), versão **0.5.0**, deploy
  `51804862695` (workflow Deploy VPS Native); sem migration nova nesta release. Tela "Avisos de vencimento"
  (Configurações, permissão `NOTIFICATION_MANAGE`) e assunto do e-mail citando as vencidas (PR #27).
  Rollback: `sudo /opt/fincontrol/bin/rollback 8bfbce2f729f` (release anterior).
  Avisos de vencimento por e-mail (backend, PR #26): release intermediária `8bfbce2f729f` (deploy `51801177257`,
  ainda exibia v0.4.1) aplicou a migration `202612251800_integracoes_create_notifications.sql`. Agendador seg-sex
  a partir de 07:30 (janela de 4h), um envio por destinatário/dia; **desligado por padrão**: depende de
  `NOTIFICATIONS_ENABLED=true` no `.env` da VPS (script `docs/habilitar-avisos-vps.sh`, roteiro em
  `docs/VALIDACAO-AVISOS-VENCIMENTO-VPS.md`). SMTP validado com envio real de teste (e-mail recebido).
  Pendente: cadastrar os destinatários reais, ligar `NOTIFICATIONS_ENABLED` e conferir o primeiro aviso agendado.
  Próximas fases: resumo semanal de segunda e canal WhatsApp (whatsapp-saas, API oficial Meta; exige template aprovado).
- Release anterior `cb3ecb894d5142c2c149e83612211ff6b15aef8c` (25/12/2026), versão **0.4.1**, deploy
  `51797289087` (workflow Deploy VPS Native); sem migration nova. Fornecedor: Logradouro deixa de aparecer como
  obrigatório (PR #24). Cadastro rápido de fornecedor validado em produção: categoria "Fornecedor" e status "Ativo" por padrão.
  Rollback: `sudo /opt/fincontrol/bin/rollback 9543332c1ca0` (release anterior).
- Release anterior `9543332c1ca0ec1a25fef1535f7a2ce329ce1e74` (25/12/2026), versão **0.4.0**, deploy
  `51794151865` (workflow Deploy VPS Native); sem migration nova. Primeira release com versão atualizada e tela
  Histórico de atualizações (`/changelog`, PR #21). Inclui Agenda com todas as contas (#17), `npm audit fix` (#18),
  `fast-xml-parser` 5.12.2 (#19) e `unzipper` 0.12.5 (#20).
  Rollback: `sudo /opt/fincontrol/bin/rollback 256fefe07a23` (release anterior).
  Validado em produção (25/12): versão 0.4.0 e Histórico de atualizações, importação de NF-e real (`fast-xml-parser` 5)
  e exportação Excel (`unzipper` 0.12.5).
- Release anterior `256fefe07a23` (25/12, v0.3.1), `b51ec4dff361` (25/12, v0.3.0). Histórico completo por versão: `apps/web/src/changelog/CHANGELOG.md`.
- Release anterior `c1f5ef67ebaf271d62f7d8cc08a6d905402f6ff7` (22/12/2026), deploy
  `51213648524` (workflow Deploy VPS Native); sem migration nova.
  Inclui: estorno de baixa herda a data da baixa original, evitando "Saldo insuficiente" ao refazer
  a baixa na data original (PR #15). Vale só para novos estornos; os 4 antigos não foram alterados.
  Rollback: `sudo /opt/fincontrol/bin/rollback 5e5010f41726` (release anterior).
- Release anterior `5e5010f41726f915c314fb911e9a94c8b38b8c6f` (22/12/2026), deploy `51189890925`:
  `today()` em America/Sao_Paulo (web e API), busca e cadastro rápido de fornecedor e resumo
  "N × valor" das parcelas na Nova Conta a Pagar (PRs #7, #8, #10, #11, #12, #13). Rollback desta: `cf6f5db30ab1`.
- Anteriores: `0ace2b65a1b1` (31/10, deploy `41232755286`), `8c4ac7473f27` (deploy `41227331581`) e
  `478bcb735c41` (deploy `39453420210`, 20/10). Aceite visual da 0ace2b6 (fornecedores e payables) segue pendente.
- Conector DFe → FinControl **em produção desde 01/11/2026** (PR #3, release `aa3bf7236dbb`); ver seção abaixo.

## Manutenção da VPS (25 a 28/12/2026)

Scripts versionados em `manutencao/` (README com o passo a passo); todos começam em simulação e só apagam com `--apply`
e a palavra `APAGAR`. As saídas de análise (`analise*.txt`) contêm nomes de servidor/caminhos e estão no `.gitignore`.

- **Disco (`/`, 48 GB):** 86% usado (6,9 GB livres) em 25/12 → 66% após a limpeza manual de releases (~10 GB) → **61% (19 GB
  livres) em 28/12**. A causa era o `node_modules` de cada release da API (~270 MB cada); DFe XMLs e o banco não pesam
  (XMLs 15 MB; PostgreSQL do FinControl 20 MB).
- **Releases da API:** o deploy poda sozinho desde a v0.5.1 (`deploy/vps/bin/prune-releases`, PR #30): mantém as 6 mais
  recentes + a atual + a anterior (rollback), API e site alinhados; falha na poda não derruba o deploy. A v0.5.1 ainda rodou
  o script antigo; a primeira poda automática foi no deploy da v0.6.0.
- **Docker:** removidos os containers de teste `ballance-*`, `dfe_staging_*` e `zoho-study-*` com seus volumes
  (35 → 13 containers), as 4 imagens do ballance e o container parado `dfe-staging-web-api`. **Mantidos de propósito:**
  `paylo-ia-api-1` (parado, o dono ainda vai rever) e `/srv/dfe/staging-web` (1,9 MB, com `access/grants.json`).
  Pendente de conferir: a imagem `dfe-staging` (597 MB) ainda constava na lista. `postgres:16-alpine` é usada pelo
  `dfe_vps_postgres` (não remover). Nunca usar `docker system prune -a`, `docker volume prune` nem `compose down -v`.
- **Log do PM2:** rotação instalada em 28/12 (`/etc/logrotate.d/fincontrol-pm2`: gira acima de 20 MB, 8 cópias comprimidas,
  `copytruncate`, sem reiniciar a API). Verificado: API saudável e gravando log após a rotação forçada.
- **Resumo dos scripts:** `analisar-espaco-vps.sh`, `detalhar-diretorios-vps.sh`, `limpar-releases-fincontrol.sh`,
  `limpar-docker-sem-uso.sh`, `rotacao-log-pm2.sh`.
- **Ainda não feito (opcional):** retenção de backups diários do CloudPanel (~700 MB, definida no CloudPanel), releases
  (~1,2 GB) e backups (~290 MB) do DFe (têm `rollback.py` próprio: ver `ls -l /srv/dfe` antes), vídeos antigos do
  socialbot (`media/reels`, ~1,1 GB, decisão do dono), cache do npm (~370 MB) e do apt (~180 MB).

## Pacote de 31/10 — publicado

- Abas Contas/Cancelados; busca normal exclui cancelados, histórico preservado.
- Cancelamento atualiza Agenda/resumos e apresenta recusas da API.
- “Geração da série concluída” distingue geração de pagamento.
- Salvar edição retorna à origem; lista restaura filtros/aba/página.
- Checagem completa STATUS OK: `checar_alteracao_20261031_121151.log`.
- Teste PostgreSQL isolado de cancelamento/Agenda/histórico passou com rollback.
  Base temporária encerrada; dados reais não foram alterados.
- Commits `b5765bf` e `8c4ac74` na branch feature/matriz-filial-xml.

## Conector DFe (em produção desde 01/11/2026)

- Decisão do usuário: pull pela rede interna (mesma VPS), chave estática por consumidor,
  somente `procNFe`. Lado DFe: API `/api/integracao/v1` (repositório dfe-sefa-enhaced).
- Lado FinControl: `apps/api/src/domains/integrations/` (cliente, parser, sync, agendador).
- Produção: migration `202610311900` aplicada pelo deploy; `.env` com `DFE_API_BASE_URL=http://127.0.0.1:18003`,
  chave e usuário autor; `DFE_SYNC_ENABLED=true`. Duas empresas (CNPJ 19330326000105 e 51309435000153).
- Primeira carga (01/11): empresa 19330326000105 importou 7 notas novas; 51309435000153 tratou todas como
  duplicatas (já importadas manualmente). Nenhuma conta a pagar gerada automaticamente.
- Travou no 1º NSU até o DFe aceitar o caminho dos XMLs (`DFE_INTEGRACAO_XML_ROOTS` e caminho relativo a `backend/`):
  era problema de leitura no DFe, não XML ausente. A ressalva (XML que nunca aparece) não se confirmou até agora.
- Agenda por horário: seg-sex 7h-18h a cada 5 min; fora disso, 30 min. Confirmada em produção em 22/12/2026
  (cursores sem `last_error`, 34 notas importadas; detalhes e item não verificado em [NEXT_TASK.md](NEXT_TASK.md)).

## Ambiente local recuperado

- Banco original recuperado em cópia isolada (porta 55435, volume
  `fincontrol_recovered_20261031`); dados conferidos contra o checkpoint de 20/10.
- Docker ativo usa `/mnt/docker-data`; cópia antiga em `/home/docker-data-old`
  preservada, sem alteração. Data-root não foi trocado.
- Evidências: [localização](docs/LOCAL-DOCKER-RECOVERY-2026-10-31.md).
- Code Review Graph 2.3.9: 262 arquivos, índice privado em `.local/code-review-graph`.

## Pendências preservadas

- Validar/publicar controladamente o pacote local quando autorizado.
- Conferir relatórios Pagamentos realizados e Previsto x pago com dados reais.
- Revisar avisos preexistentes em @fastify/busboy e node-forge separadamente.

Histórico integral por assunto: [índice](docs/history/continuity-2026-10-31/README.md).
Próxima ação: [NEXT_TASK.md](NEXT_TASK.md).
