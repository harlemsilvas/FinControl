#!/usr/bin/env bash
# Analise de espaco em disco da VPS. SOMENTE LEITURA: nao apaga, nao move, nao altera nada,
# nao executa prune/rm/down. Rodar como o usuario "deploy" (usa sudo para ler diretorios de outros usuarios).
#
# Uso:   bash analisar-espaco-vps.sh
# Saida: tela + arquivo ~/analise-espaco-AAAAMMDD-HHMMSS.txt (nao inclui senhas nem conteudo de .env).
# Dica:  roda com baixa prioridade de CPU/disco (nice/ionice) para nao atrapalhar a producao.
# Variaveis opcionais: FAST=1 (pula a varredura da raiz /, que e a parte mais lenta), OUT=arquivo.
set -u

SUDO="${SUDO-sudo}"
APP_ROOT="${APP_ROOT:-/opt/fincontrol}"
WEB_ROOT="${WEB_ROOT:-/var/www/hrmmotos.com.br/fincontrol}"
DFE_ENV="${DFE_ENV:-/etc/dfe/dfe.env}"
PG_CONTAINER="${PG_CONTAINER:-fincontrol_postgres}"
FAST="${FAST:-0}"
OUT="${OUT:-$HOME/analise-espaco-$(date +%Y%m%d-%H%M%S).txt}"

low() {   # executa com prioridade baixa
  if command -v ionice >/dev/null 2>&1; then nice -n 19 ionice -c3 "$@"; else nice -n 19 "$@"; fi
}
sec() { printf '\n\n=================== %s ===================\n' "$*"; }
sub() { printf '\n--- %s ---\n' "$*"; }
exists() { $SUDO test -e "$1" 2>/dev/null; }
size_of() { $SUDO du -sh "$1" 2>/dev/null | cut -f1; }

main() {
  echo "Analise de espaco - $(date '+%d/%m/%Y %H:%M:%S') - host $(hostname)"
  echo "(somente leitura; nada foi alterado)"
  [[ -n "$SUDO" ]] && $SUDO -v 2>/dev/null

  sec "1. DISCO: visao geral"
  df -hT -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null
  sub "inodes (muitos arquivos pequenos enchem inodes mesmo com espaco livre)"
  df -i -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null

  sec "2. MAIORES DIRETORIOS"
  if [[ "$FAST" == "1" ]]; then echo "FAST=1: varredura da raiz ignorada."; else
    sub "raiz (/), um nivel, no mesmo disco"
    low $SUDO du -xh --max-depth=1 / 2>/dev/null | sort -h | tail -15
  fi
  sub "/var, /opt, /home, /srv (um nivel)"
  for d in /var /opt /home /srv; do exists "$d" && low $SUDO du -xh --max-depth=1 "$d" 2>/dev/null | sort -h | tail -8; done

  sec "3. FINCONTROL ($APP_ROOT)"
  if exists "$APP_ROOT"; then
    low $SUDO du -h --max-depth=1 "$APP_ROOT" 2>/dev/null | sort -h
    sub "releases da API (a atual esta marcada)"
    cur="$($SUDO readlink "$APP_ROOT/current" 2>/dev/null)"
    echo "current -> ${cur:-?}"
    echo "quantidade: $($SUDO ls -1 "$APP_ROOT/releases" 2>/dev/null | wc -l)"
    for r in $($SUDO ls -1t "$APP_ROOT/releases" 2>/dev/null); do
      mark=""; [[ "$cur" == *"/$r" ]] && mark="  <== ATUAL"
      printf '%8s  %s%s\n' "$(size_of "$APP_ROOT/releases/$r")" "$r" "$mark"
    done
    sub "backups do banco ($APP_ROOT/shared/backups)"
    if exists "$APP_ROOT/shared/backups"; then
      echo "total: $(size_of "$APP_ROOT/shared/backups")   dumps: $($SUDO find "$APP_ROOT/shared/backups" -type f -name '*.dump' 2>/dev/null | wc -l)"
      $SUDO find "$APP_ROOT/shared/backups" -type f -name '*.dump' -printf '%TY-%Tm-%Td  %s  %f\n' 2>/dev/null | sort | awk '{printf "%s  %8.1f MB  %s\n",$1,$2/1048576,$3}' | sed -n '1,3p;$p'
      echo "(mostra os 3 mais antigos e o mais recente; retencao padrao do backup-db: 14 dias)"
    fi
    sub "uploads/anexos e armazenamento"
    for d in shared/uploads storage .local/storage shared/exports; do exists "$APP_ROOT/$d" && printf '%8s  %s\n' "$(size_of "$APP_ROOT/$d")" "$APP_ROOT/$d"; done
    sub "logs do PM2"
    exists "$APP_ROOT/.pm2/logs" && { printf '%8s  %s\n' "$(size_of "$APP_ROOT/.pm2/logs")" "$APP_ROOT/.pm2/logs"; $SUDO find "$APP_ROOT/.pm2/logs" -type f -printf '%s %f\n' 2>/dev/null | sort -rn | head -5 | awk '{printf "%8.1f MB  %s\n",$1/1048576,$2}'; }
  else echo "$APP_ROOT nao encontrado"; fi
  sub "frontend ($WEB_ROOT)"
  if exists "$WEB_ROOT"; then
    echo "total: $(size_of "$WEB_ROOT")   releases: $($SUDO ls -1 "$WEB_ROOT/releases" 2>/dev/null | wc -l)"
    exists "$WEB_ROOT/releases" && low $SUDO du -sh "$WEB_ROOT"/releases/* 2>/dev/null | sort -h | tail -12
  else echo "$WEB_ROOT nao encontrado"; fi

  sec "4. DFe (XMLs de NF-e)"
  echo "Diretorios com nome dfe*/xmls_dfe em /opt /srv /var/www /home (ate 3 niveis):"
  $SUDO find /opt /srv /var/www /home -maxdepth 3 -type d \( -iname '*dfe*' -o -name 'xmls_dfe' \) 2>/dev/null | while read -r d; do printf '%8s  %s\n' "$(size_of "$d")" "$d"; done
  roots=""
  if exists "$DFE_ENV"; then
    roots="$($SUDO grep -E '^DFE_INTEGRACAO_XML_ROOTS=' "$DFE_ENV" 2>/dev/null | cut -d= -f2- | tr -d "\"'")"
    echo; echo "DFE_INTEGRACAO_XML_ROOTS=${roots:-<vazio>}   (somente esta variavel foi lida de $DFE_ENV)"
  else echo "$DFE_ENV nao encontrado"; fi
  IFS=':' read -ra dirs <<< "$roots"
  for d in "${dirs[@]}"; do
    [[ -z "$d" ]] && continue
    sub "XMLs em $d"
    if ! exists "$d"; then echo "(caminho nao existe como absoluto; pode ser relativo ao release do DFe)"; continue; fi
    echo "tamanho total: $(size_of "$d")"
    echo "arquivos .xml: $($SUDO find "$d" -type f -name '*.xml' 2>/dev/null | wc -l)"
    echo "outros tipos de arquivo (por extensao, quantidade):"
    $SUDO find "$d" -type f 2>/dev/null | sed -E 's/.*\.([A-Za-z0-9]+)$/\1/; t; s/.*/(sem extensao)/' | sort | uniq -c | sort -rn | head -6
    echo "XMLs por mes de gravacao (ano-mes, quantidade, MB):"
    $SUDO find "$d" -type f -name '*.xml' -printf '%TY-%Tm %s\n' 2>/dev/null | awk '{c[$1]++; s[$1]+=$2} END {for (k in c) printf "%s  %6d  %8.1f MB\n",k,c[k],s[k]/1048576}' | sort
  done

  sec "5. DOCKER"
  if command -v docker >/dev/null 2>&1; then
    echo "data-root: $($SUDO docker info --format '{{.DockerRootDir}}' 2>/dev/null)"
    sub "resumo (images / containers / volumes / build cache; RECLAIMABLE = o que nao esta em uso)"
    $SUDO docker system df 2>&1
    sub "containers (todos, com tamanho de escrita)"
    $SUDO docker ps -a --size --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Size}}' 2>&1
    sub "imagens"
    $SUDO docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.Size}}\t{{.CreatedSince}}' 2>&1
    echo "imagens sem tag (dangling): $($SUDO docker images -f dangling=true -q 2>/dev/null | wc -l)"
    sub "volumes (tamanho e se algum container os usa)"
    $SUDO docker system df -v 2>/dev/null | awk '/^Local Volumes space usage/{p=1} p' | head -30
    echo "volumes sem uso (dangling): $($SUDO docker volume ls -f dangling=true -q 2>/dev/null | wc -l)  (NAO remover sem conferir: podem conter dados)"
    sub "logs dos containers (json-file; crescem sem limite se nao houver rotacao)"
    for c in $($SUDO docker ps -aq 2>/dev/null); do
      n="$($SUDO docker inspect --format '{{.Name}}' "$c" 2>/dev/null)"; p="$($SUDO docker inspect --format '{{.HostConfig.LogConfig.Type}}|{{.LogPath}}' "$c" 2>/dev/null)"
      sz="$($SUDO stat -c %s "${p#*|}" 2>/dev/null || echo 0)"
      printf '%10.1f MB  %s  (driver: %s)\n' "$(awk -v s="$sz" 'BEGIN{print s/1048576}')" "$n" "${p%%|*}"
    done | sort -rn
    sub "configuracao global de rotacao de logs do Docker"
    $SUDO cat /etc/docker/daemon.json 2>/dev/null || echo "(sem /etc/docker/daemon.json: logs nao tem limite global)"
  else echo "docker nao encontrado"; fi

  sec "6. BANCO DE DADOS (PostgreSQL no Docker)"
  if command -v docker >/dev/null 2>&1 && $SUDO docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$PG_CONTAINER"; then
    $SUDO docker exec "$PG_CONTAINER" psql -U fincontrol_app -d fincontrol -At -F '  ' -c "select datname, pg_size_pretty(pg_database_size(datname)) from pg_database order by pg_database_size(datname) desc" 2>&1
    sub "15 maiores tabelas do banco fincontrol (com indices)"
    $SUDO docker exec "$PG_CONTAINER" psql -U fincontrol_app -d fincontrol -At -F '  ' -c "select n.nspname||'.'||c.relname, pg_size_pretty(pg_total_relation_size(c.oid)) from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname not in ('pg_catalog','information_schema') order by pg_total_relation_size(c.oid) desc limit 15" 2>&1
  else echo "container $PG_CONTAINER nao esta rodando (ou docker indisponivel)"; fi

  sec "7. LOGS DO SISTEMA"
  command -v journalctl >/dev/null 2>&1 && journalctl --disk-usage 2>/dev/null
  printf '%8s  /var/log\n' "$(size_of /var/log)"
  sub "15 maiores arquivos em /var/log"
  $SUDO find /var/log -type f -printf '%s %p\n' 2>/dev/null | sort -rn | head -15 | awk '{printf "%8.1f MB  %s\n",$1/1048576,$2}'

  sec "8. OUTROS CONSUMIDORES COMUNS"
  for d in /var/cache/apt /var/lib/apt/lists /tmp /var/tmp /root /var/lib/snapd /var/lib/mysql /var/lib/postgresql; do exists "$d" && printf '%8s  %s\n' "$(size_of "$d")" "$d"; done
  for d in /home/*; do [[ -d "$d" ]] && printf '%8s  %s\n' "$(size_of "$d")" "$d"; done
  echo "kernels instalados: $(dpkg -l 'linux-image-[0-9]*' 2>/dev/null | grep -c '^ii')"

  sec "9. FIM"
  df -h / 2>/dev/null | tail -1
  echo "Arquivo salvo em: $OUT"
}

main 2>&1 | tee "$OUT"
