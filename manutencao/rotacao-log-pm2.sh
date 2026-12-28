#!/usr/bin/env bash
# Instala rotacao (logrotate) para os logs do PM2 do FinControl, que hoje crescem sem limite
# (fincontrol-api-out.log chegou a ~180 MB). Usa "copytruncate": o PM2/Node nao precisa ser reiniciado.
#
# Regras: o logrotate do sistema confere todo dia e gira o arquivo quando ele passar de 20 MB; guarda 8 copias
# comprimidas (a mais recente fica sem compactar). Arquivos: /opt/fincontrol/.pm2/logs/*.log e /opt/fincontrol/.pm2/pm2.log
#
# Uso:
#   bash rotacao-log-pm2.sh                 # simulacao: mostra a configuracao e valida com "logrotate -d"
#   bash rotacao-log-pm2.sh --apply         # grava /etc/logrotate.d/fincontrol-pm2 e valida
#   bash rotacao-log-pm2.sh --apply --now   # alem disso, gira agora (reduz o log grande de imediato)
set -u

SUDO="${SUDO-sudo}"
PM2_HOME_DIR="${PM2_HOME_DIR:-/opt/fincontrol/.pm2}"
CONF="/etc/logrotate.d/fincontrol-pm2"
APPLY=0; NOW=0
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --now) NOW=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Argumento desconhecido: $arg" >&2; exit 2 ;;
  esac
done
fail() { echo "ERRO: $*" >&2; exit 1; }
command -v logrotate >/dev/null 2>&1 || fail "logrotate nao esta instalado (sudo apt install logrotate)."
$SUDO test -d "$PM2_HOME_DIR/logs" || fail "$PM2_HOME_DIR/logs nao existe."

tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT
cat > "$tmp" <<CONF
$PM2_HOME_DIR/logs/*.log $PM2_HOME_DIR/pm2.log {
    su fincontrol fincontrol
    size 20M
    rotate 8
    compress
    delaycompress
    missingok
    notifempty
    copytruncate
}
CONF

echo "== Estado atual dos logs =="; $SUDO du -sh "$PM2_HOME_DIR/logs"/* "$PM2_HOME_DIR/pm2.log" 2>/dev/null
echo; echo "== Configuracao ($CONF) =="; cat "$tmp"
echo; echo "== Validacao (logrotate -d, nao altera nada) =="
$SUDO logrotate -d "$tmp" 2>&1 | tail -25

if (( ! APPLY )); then echo; echo "SIMULACAO: nada foi instalado. Para instalar: bash $0 --apply [--now]"; exit 0; fi

$SUDO install -o root -g root -m 644 "$tmp" "$CONF" || fail "nao consegui gravar $CONF"
echo; echo "Instalado: $CONF"
$SUDO logrotate -d "$CONF" >/dev/null 2>&1 || fail "configuracao invalida segundo o logrotate (veja: sudo logrotate -d $CONF)"
if (( NOW )); then
  echo "Girando agora..."; $SUDO logrotate -f "$CONF" && echo "ok"
  $SUDO du -sh "$PM2_HOME_DIR/logs"/* 2>/dev/null
fi
echo "Depois do rotate, confirme que a API continua gravando: sudo -u fincontrol env PM2_HOME=$PM2_HOME_DIR pm2 logs fincontrol-api --lines 5 --nostream"
