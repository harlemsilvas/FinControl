#!/usr/bin/env bash
# Testa deploy/vps/bin/prune-releases com arvores falsas (sem root, sem tocar em nada real).
set -uo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
prune="$repo_dir/deploy/vps/bin/prune-releases"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failures=0

ok()   { echo "ok   - $1"; }
nok()  { echo "FAIL - $1"; failures=$((failures + 1)); }
cond()  { eval "$1"; }
check() { if cond "$2"; then ok "$1"; else nok "$1"; fi; }
sha() { printf '%012x' "$1"; }   # nomes de 12 hex: 000000000001, 000000000002...

# monta APP/WEB com N releases (1 = mais antiga), current = $2, links e pastas fora do padrao incluidos
build() {  # $1=dir base, $2=quantidade, $3=indice do current
  local base="$1" n="$2" cur="$3" i
  rm -rf "$base"; mkdir -p "$base/app/releases" "$base/web/releases" "$base/elsewhere"
  for i in $(seq 1 "$n"); do
    mkdir -p "$base/app/releases/$(sha "$i")" "$base/web/releases/$(sha "$i")"
    echo x > "$base/app/releases/$(sha "$i")/blob"
    touch -d "2026-12-$(printf %02d "$i")" "$base/app/releases/$(sha "$i")" "$base/web/releases/$(sha "$i")"
  done
  mkdir -p "$base/web/releases/$(sha 99)"                    # web sem par na API (sobra de limpeza antiga)
  mkdir "$base/app/releases/NAO-E-SHA"; ln -s ../../elsewhere "$base/app/releases/linkx"
  ln -sfn "$base/app/releases/$(sha "$cur")" "$base/app/current"
  ln -sfn "$base/web/releases/$(sha "$cur")" "$base/web/current"
}
run() { local base="$1"; shift; APP_ROOT="$base/app" WEB_ROOT="$base/web" "$@" "$prune" ${PRUNE_ARGS:-} 2>&1; }
has() { [[ -d "$1/releases/$(sha "$2")" ]]; }

# 1) mantem as 4 mais recentes, remove o resto nas DUAS pastas e a web sem par
b="$work/t1"; build "$b" 10 10
out="$(RELEASES_TO_KEEP=4 run "$b" env)"
check "mantem as 4 mais novas na API (7..10)" 'for i in 7 8 9 10; do has "$b/app" $i || return 1; done'
check "remove as antigas na API (1..6)" 'for i in 1 2 3 4 5 6; do ! has "$b/app" $i || return 1; done'
check "web fica alinhada com a API (7..10; remove 1..6 e a sem par)" 'for i in 7 8 9 10; do has "$b/web" $i || return 1; done; for i in 1 2 3 4 5 6 99; do ! has "$b/web" $i || return 1; done'
check "ignora pasta fora do padrao e link simbolico" '[[ -d "$b/app/releases/NAO-E-SHA" && -L "$b/app/releases/linkx" && -d "$b/elsewhere" ]]'
check "current continua valido" '[[ -d "$(readlink -f "$b/app/current")" && -d "$(readlink -f "$b/web/current")" ]]'
check "resumo informa as remocoes" '[[ "$out" == *"removidas 13 pasta"* ]]'   # 6 API + 7 web (1..6 e 99)

# 2) current NAO e o mais novo (rollback em uso): nunca remove, mesmo fora do top-N
b="$work/t2"; build "$b" 10 2
RELEASES_TO_KEEP=3 run "$b" env >/dev/null
check "mantem o current mesmo antigo (02) + as 3 mais novas" 'has "$b/app" 2 && has "$b/web" 2 && for i in 8 9 10; do has "$b/app" $i || return 1; done'
check "remove o que nao e current nem recente" '! has "$b/app" 1 && ! has "$b/app" 5'

# 3) release protegida (rollback) fica mesmo fora do top-N
b="$work/t3"; build "$b" 10 10
PROTECT_RELEASES="$(sha 3)" RELEASES_TO_KEEP=3 run "$b" env >/dev/null
check "mantem a protegida (03) nas duas pastas" 'has "$b/app" 3 && has "$b/web" 3'

# 4) simulacao nao remove nada
b="$work/t4"; build "$b" 10 10
out="$(PRUNE_ARGS=--dry-run RELEASES_TO_KEEP=3 run "$b" env)"
check "--dry-run nao remove nada" '[[ "$(ls "$b/app/releases" | grep -cE "^[0-9a-f]{12}$")" == 10 ]]'
check "--dry-run anuncia o que removeria" '[[ "$out" == *"[simulacao] removeria"* ]]'

# 5) current fora de releases/ => nao faz nada
b="$work/t5"; build "$b" 10 10; ln -sfn "$b/elsewhere" "$b/app/current"
out="$(RELEASES_TO_KEEP=3 run "$b" env)"
check "current fora de releases: nada removido" '[[ "$(ls "$b/app/releases" | grep -cE "^[0-9a-f]{12}$")" == 10 && "$out" == *"nada removido"* ]]'

# 6) RELEASES_TO_KEEP invalido e recusado
b="$work/t6"; build "$b" 5 5
RELEASES_TO_KEEP=2 run "$b" env >/dev/null; code=$?
check "RELEASES_TO_KEEP=2 e recusado (codigo 2) e nada e removido" '[[ $code == 2 && "$(ls "$b/app/releases" | grep -cE "^[0-9a-f]{12}$")" == 5 ]]'

# 7) poucas releases: nada a remover
b="$work/t7"; build "$b" 4 4
RELEASES_TO_KEEP=6 run "$b" env >/dev/null
check "menos releases que o limite: mantem todas (API)" '[[ "$(ls "$b/app/releases" | grep -cE "^[0-9a-f]{12}$")" == 4 ]]'

echo; (( failures == 0 )) && echo "Todos os testes passaram." || { echo "$failures teste(s) falharam."; exit 1; }
