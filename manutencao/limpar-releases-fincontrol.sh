#!/usr/bin/env bash
# Remove releases ANTIGAS da API do FinControl em /opt/fincontrol/releases (cada uma ocupa ~270 MB por causa do node_modules).
# Tambem serve para outros apps no mesmo formato (--releases/--current), p.ex. o DFe em /srv/dfe.
# Por padrao e SIMULACAO: so mostra o que seria removido. Nada e apagado sem --apply e sem digitar APAGAR.
#
# Uso:
#   bash limpar-releases-fincontrol.sh               # simulacao, mantem a atual + as 5 mais recentes
#   bash limpar-releases-fincontrol.sh --keep 8      # mantem a atual + as 8 mais recentes
#   bash limpar-releases-fincontrol.sh --apply       # apaga de verdade (pede confirmacao)
#
# Outro app com o mesmo formato (pasta de releases + link "current"), sempre comece pela simulacao:
#   bash limpar-releases-fincontrol.sh --releases /srv/dfe/releases --current /srv/dfe/current --keep 4
#
# Protecoes: nunca remove o alvo de "current"; so considera diretorios com nome de SHA (7 a 40 hex) dentro
# de releases/; ignora links simbolicos; aborta se "current" nao apontar para dentro de releases/.
# NAO mexe em banco, .env, backups, uploads nem no frontend (/var/www).
set -u

SUDO="${SUDO-sudo}"
APP_ROOT="${APP_ROOT:-/opt/fincontrol}"
KEEP=5
APPLY=0
REL=""
CUR_LINK=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --keep) KEEP="${2:-}"; shift 2 ;;
    --apply) APPLY=1; shift ;;
    --releases) REL="${2:-}"; shift 2 ;;
    --current) CUR_LINK="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "Argumento desconhecido: $1" >&2; exit 2 ;;
  esac
done
[[ "$KEEP" =~ ^[0-9]+$ ]] || { echo "--keep precisa ser um numero" >&2; exit 2; }
(( KEEP >= 2 )) || { echo "--keep minimo e 2 (precisa sobrar uma release para rollback)" >&2; exit 2; }

REL="${REL:-$APP_ROOT/releases}"
CUR_LINK="${CUR_LINK:-$APP_ROOT/current}"
fail() { echo "ERRO: $*" >&2; exit 1; }
$SUDO test -d "$REL" || fail "$REL nao existe"

CURRENT="$($SUDO readlink -f "$CUR_LINK" 2>/dev/null)"
[[ -n "$CURRENT" && "$CURRENT" == "$REL/"* ]] || fail "'current' nao aponta para dentro de $REL (aponta para: ${CURRENT:-nada}). Abortando por seguranca."
echo "Release ATUAL (protegida): $(basename "$CURRENT")"

mapfile -t ALL < <($SUDO ls -1t "$REL" 2>/dev/null)
keep_list=(); remove_list=(); n=0
for name in "${ALL[@]}"; do
  dir="$REL/$name"
  [[ "$name" =~ ^[0-9a-f]{7,40}$ ]] || { echo "ignorado (nome fora do padrao): $name"; continue; }
  $SUDO test -L "$dir" && { echo "ignorado (link simbolico): $name"; continue; }
  $SUDO test -d "$dir" || continue
  if [[ "$($SUDO readlink -f "$dir")" == "$CURRENT" ]]; then keep_list+=("$name"); continue; fi
  n=$((n + 1))
  if (( n <= KEEP )); then keep_list+=("$name"); else remove_list+=("$name"); fi
done

echo; echo "Mantidas (${#keep_list[@]}), da mais nova para a mais antiga:"
for name in "${keep_list[@]}"; do printf '  %8s  %s\n' "$($SUDO du -sh "$REL/$name" 2>/dev/null | cut -f1)" "$name"; done

echo; echo "A REMOVER (${#remove_list[@]}):"
total=0
for name in "${remove_list[@]}"; do
  kb="$($SUDO du -sk "$REL/$name" 2>/dev/null | cut -f1)"; total=$((total + ${kb:-0}))
  printf '  %8s  %s\n' "$($SUDO du -sh "$REL/$name" 2>/dev/null | cut -f1)" "$name"
done
printf '\nEspaco a liberar: ~%.1f GB\n' "$(awk -v k="$total" 'BEGIN{print k/1048576}')"
echo "Disco antes: $(df -h / | awk 'NR==2{print $4" livres ("$5" usado)"}')"

(( ${#remove_list[@]} > 0 )) || { echo "Nada a remover."; exit 0; }
if (( APPLY == 0 )); then
  echo; echo "SIMULACAO: nada foi apagado. Para apagar: bash $0 --keep $KEEP --apply"
  exit 0
fi

echo; read -r -p "Digite APAGAR para remover essas ${#remove_list[@]} releases: " answer
[[ "$answer" == "APAGAR" ]] || { echo "Cancelado. Nada foi apagado."; exit 1; }

removed=0
for name in "${remove_list[@]}"; do
  dir="$REL/$name"
  # revalida imediatamente antes de apagar
  [[ "$name" =~ ^[0-9a-f]{7,40}$ && "$dir" == "$REL/"* ]] || { echo "pulado: $name"; continue; }
  $SUDO test -L "$dir" && { echo "pulado (link): $name"; continue; }
  [[ "$($SUDO readlink -f "$dir")" == "$CURRENT" ]] && { echo "pulado (atual): $name"; continue; }
  if $SUDO rm -rf -- "$dir"; then removed=$((removed + 1)); echo "removida: $name"; else echo "FALHOU: $name" >&2; fi
done
echo; echo "Removidas: $removed de ${#remove_list[@]}"
echo "Disco depois: $(df -h / | awk 'NR==2{print $4" livres ("$5" usado)"}')"
