#!/usr/bin/env bash
# Habilita os avisos de vencimento no .env da VPS (rodar como usuario "deploy", que tem sudo).
#
# Uso:
#   bash habilitar-avisos-vps.sh          # grava NOTIFICATIONS_ENABLED=false (prepara, nao envia nada sozinho)
#   bash habilitar-avisos-vps.sh true     # liga o aviso diario
#   bash habilitar-avisos-vps.sh false    # desliga
#
# O que faz: confere o SMTP, faz backup do .env, insere/atualiza so as variaveis NOTIFICATIONS_*
# (sem duplicar), preserva dono e permissoes, reinicia a API e confere o health.
# Se a API nao subir, restaura o backup sozinho. Nunca imprime senha nem valores do SMTP.
set -euo pipefail

ENV_FILE="${ENV_FILE:-/opt/fincontrol/shared/.env}"
SUDO="${SUDO-sudo}"
PM2_BIN="${PM2_BIN:-/usr/bin/pm2}"
PM2_HOME_DIR="${PM2_HOME_DIR:-/opt/fincontrol/.pm2}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3102/health/ready}"
SKIP_RESTART="${SKIP_RESTART:-0}"

ENABLED="${1:-false}"
if [[ "$ENABLED" != "true" && "$ENABLED" != "false" ]]; then
  echo "Uso: $0 [true|false]" >&2
  exit 2
fi

fail() { echo "ERRO: $*" >&2; exit 1; }

$SUDO test -f "$ENV_FILE" || fail "Arquivo nao encontrado: $ENV_FILE"

# 1) Com NOTIFICATIONS_ENABLED=true e SMTP desligado a API nao sobe. Confere antes de mexer em qualquer coisa.
if [[ "$ENABLED" == "true" ]]; then
  $SUDO grep -qE '^SMTP_ENABLED=["'\'']?true["'\'']?[[:space:]]*$' "$ENV_FILE" \
    || fail "SMTP_ENABLED nao esta 'true' no .env. Habilite o SMTP antes de ligar os avisos."
  $SUDO grep -qE '^SMTP_HOST=.+' "$ENV_FILE" || fail "SMTP_HOST esta vazio ou ausente."
  $SUDO grep -qE '^SMTP_FROM_EMAIL=.+' "$ENV_FILE" || fail "SMTP_FROM_EMAIL esta vazio ou ausente."
fi

# 2) Backup (mantem dono/permissoes) e copia de trabalho em arquivo privado.
BACKUP="${ENV_FILE}.bak-$(date +%Y%m%d-%H%M%S)"
$SUDO cp -p "$ENV_FILE" "$BACKUP"
echo "Backup: $BACKUP"

umask 077
WORK="$(mktemp)"
trap 'rm -f "$WORK"' EXIT
$SUDO cat "$ENV_FILE" > "$WORK"
[[ -s "$WORK" && -n "$(tail -c1 "$WORK")" ]] && echo >> "$WORK"   # garante quebra de linha final

set_var() {   # atualiza a variavel se existir (uma vez); senao acrescenta ao final
  local key="$1" value="$2"
  if grep -qE "^${key}=" "$WORK"; then
    sed -i -E "s|^${key}=.*|${key}=${value}|" "$WORK"
  else
    echo "${key}=${value}" >> "$WORK"
  fi
}

# So grava a hora e a janela se ainda nao existirem (nao sobrescreve ajuste seu).
grep -qE '^NOTIFICATIONS_DAILY_TIME=' "$WORK" || set_var NOTIFICATIONS_DAILY_TIME 07:30
grep -qE '^NOTIFICATIONS_DAILY_WINDOW_HOURS=' "$WORK" || set_var NOTIFICATIONS_DAILY_WINDOW_HOURS 4
set_var NOTIFICATIONS_ENABLED "$ENABLED"

# 3) Instala preservando dono, grupo e modo do arquivo original.
if cmp -s "$WORK" <($SUDO cat "$ENV_FILE"); then
  echo "Nada mudou no .env (ja estava assim)."
  CHANGED=0
else
  OWNER="$($SUDO stat -c '%U' "$ENV_FILE")"
  GROUP="$($SUDO stat -c '%G' "$ENV_FILE")"
  MODE="$($SUDO stat -c '%a' "$ENV_FILE")"
  $SUDO install -o "$OWNER" -g "$GROUP" -m "$MODE" "$WORK" "$ENV_FILE"
  CHANGED=1
  echo ".env atualizado (dono $OWNER:$GROUP, modo $MODE)."
fi

echo "--- variaveis de avisos no .env ---"
$SUDO grep -E '^NOTIFICATIONS_' "$ENV_FILE"
echo "-----------------------------------"

if [[ "$SKIP_RESTART" == "1" ]]; then
  echo "SKIP_RESTART=1: reinicio e health ignorados."
  exit 0
fi
if [[ "$CHANGED" == "0" ]]; then
  echo "Sem mudanca: a API nao foi reiniciada."
  exit 0
fi

# 4) Reinicia a API (o PM2 le o .env no inicio) e confere o health; se falhar, volta o backup.
pm2() { $SUDO -u fincontrol env PM2_HOME="$PM2_HOME_DIR" "$PM2_BIN" "$@"; }
echo "Reiniciando a API..."
pm2 restart fincontrol-api >/dev/null

for _ in $(seq 1 30); do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    echo "API no ar (health OK)."
    echo "Avisos: NOTIFICATIONS_ENABLED=$ENABLED"
    [[ "$ENABLED" == "true" ]] && echo "Proximo aviso: dia util, a partir das 07:30 (ou em ate 5 min se ja estiver na janela)."
    exit 0
  fi
  sleep 2
done

echo "A API nao respondeu ao health em 60s. Restaurando o backup do .env..." >&2
$SUDO cp -p "$BACKUP" "$ENV_FILE"
pm2 restart fincontrol-api >/dev/null || true
fail "Backup restaurado e API reiniciada. Veja o log: sudo -u fincontrol env PM2_HOME=$PM2_HOME_DIR $PM2_BIN logs fincontrol-api --lines 60 --nostream"
