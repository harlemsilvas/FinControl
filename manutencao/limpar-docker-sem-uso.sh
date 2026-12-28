#!/usr/bin/env bash
# Remove containers Docker de teste/estudo SEM USO, por nome, junto com seus volumes e (so alguns) imagens.
# Alvos autorizados pelo dono da VPS (25/12/2026):
#   ballance-*      -> container + volumes (as imagens NAO sao removidas)
#   dfe_staging_*   -> container + volumes + imagens
#   zoho-study-*    -> container + volumes + imagens
# Protegido (nunca removido): paylo-ia-api-1 (ainda em revisao) e qualquer container EM EXECUCAO.
#
# Por padrao e SIMULACAO: so lista. Nada e apagado sem --apply e sem digitar APAGAR.
# Uso:
#   bash limpar-docker-sem-uso.sh            # simulacao
#   bash limpar-docker-sem-uso.sh --apply    # apaga (pede confirmacao)
#
# Regras de seguranca: remove por NOME EXATO (nunca "prune"); volume so e removido se NENHUM outro container
# (parado ou nao) o usa; imagem so se nenhum outro container a usa; sem "-f" (se algo estiver em uso, o Docker
# recusa e o script apenas relata). NAO mexe em fincontrol_postgres, DFe de producao nem outros projetos.
set -u

D="${DOCKER:-docker}"
SUDO="${SUDO-sudo}"
APPLY=0
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) echo "Argumento desconhecido: $arg" >&2; exit 2 ;;
  esac
done
dk() { $SUDO $D "$@"; }
fail() { echo "ERRO: $*" >&2; exit 1; }

NAME_RE='^(ballance-|dfe_staging_|zoho-study-)'
IMAGE_RE='^(dfe_staging_|zoho-study-)'
PROTECTED=" paylo-ia-api-1 fincontrol_postgres "

dk version >/dev/null 2>&1 || fail "nao consegui falar com o Docker (precisa de sudo?)."

declare -A state=() image=() cid=()
all_names=()
while IFS='|' read -r name id st; do
  [[ -n "$name" ]] || continue
  all_names+=("$name"); state["$name"]="$st"; cid["$name"]="$id"
done < <(dk ps -a --format '{{.Names}}|{{.ID}}|{{.State}}')

target=(); skipped_running=()
for name in "${all_names[@]}"; do
  [[ "$name" =~ $NAME_RE ]] || continue
  [[ "$PROTECTED" == *" $name "* ]] && continue
  if [[ "${state[$name]}" == "running" || "${state[$name]}" == "restarting" ]]; then skipped_running+=("$name"); continue; fi
  target+=("$name")
done
(( ${#target[@]} > 0 )) || { echo "Nenhum container alvo parado encontrado. Nada a fazer."; (( ${#skipped_running[@]} )) && echo "Em execucao (ignorados): ${skipped_running[*]}"; exit 0; }

is_target() { local n; for n in "${target[@]}"; do [[ "$n" == "$1" ]] && return 0; done; return 1; }
inspect_of() { dk inspect -f '{{.Image}}|{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}},{{end}}{{end}}' "$1" 2>/dev/null; }

# O que os containers que FICAM (nao alvo) usam: volumes e imagens que nao podem ser removidos.
declare -A used_vol=() used_img=()
for name in "${all_names[@]}"; do
  is_target "$name" && continue
  IFS='|' read -r img vols < <(inspect_of "${cid[$name]}")
  [[ -n "${img:-}" ]] && used_img["$img"]=1
  IFS=',' read -ra vv <<< "${vols:-}"; for v in "${vv[@]}"; do [[ -n "$v" ]] && used_vol["$v"]=1; done
done

declare -A cand_vol=() cand_img=() img_from=()
for name in "${target[@]}"; do
  IFS='|' read -r img vols < <(inspect_of "${cid[$name]}")
  IFS=',' read -ra vv <<< "${vols:-}"; for v in "${vv[@]}"; do [[ -n "$v" ]] && cand_vol["$v"]="$name"; done
  [[ "$name" =~ $IMAGE_RE && -n "${img:-}" ]] && { cand_img["$img"]=1; img_from["$img"]="$name"; }
done
rm_vols=(); keep_vols=(); rm_imgs=(); keep_imgs=()
for v in "${!cand_vol[@]}"; do if [[ -n "${used_vol[$v]:-}" ]]; then keep_vols+=("$v"); else rm_vols+=("$v"); fi; done
for i in "${!cand_img[@]}"; do if [[ -n "${used_img[$i]:-}" ]]; then keep_imgs+=("$i"); else rm_imgs+=("$i"); fi; done

echo "== Situacao atual =="; df -h / | tail -1; dk system df 2>/dev/null
echo; echo "== CONTAINERS a remover (${#target[@]}) =="
for name in "${target[@]}"; do printf '  %-40s %s\n' "$name" "${state[$name]}"; done
(( ${#skipped_running[@]} )) && echo "  (em execucao, ignorados: ${skipped_running[*]})"
echo; echo "== VOLUMES a remover (${#rm_vols[@]}) =="
for v in "${rm_vols[@]}"; do
  mp="$(dk volume inspect -f '{{.Mountpoint}}' "$v" 2>/dev/null)"
  printf '  %8s  %s  (de %s)\n' "$([[ -n "$mp" ]] && $SUDO du -sh "$mp" 2>/dev/null | cut -f1)" "$v" "${cand_vol[$v]}"
done
(( ${#keep_vols[@]} )) && { echo "  mantidos (usados por outro container): ${keep_vols[*]}"; }
echo; echo "== IMAGENS a remover (${#rm_imgs[@]}) =="
for i in "${rm_imgs[@]}"; do
  printf '  %8s  %s  (de %s)\n' "$(dk image inspect -f '{{.Size}}' "$i" 2>/dev/null | awk '{printf "%.0fMB", $1/1048576}')" "$(dk image inspect -f '{{index .RepoTags 0}}' "$i" 2>/dev/null || echo "$i")" "${img_from[$i]}"
done
(( ${#keep_imgs[@]} )) && echo "  mantidas (usadas por outro container): ${keep_imgs[*]}"

if (( ! APPLY )); then
  echo; echo "SIMULACAO: nada foi apagado. Para executar: bash $0 --apply"; exit 0
fi

echo; echo "ATENCAO: isso apaga os itens acima de forma permanente (volumes incluidos)."
read -r -p "Digite APAGAR para confirmar: " answer
[[ "$answer" == "APAGAR" ]] || { echo "Cancelado."; exit 1; }

for name in "${target[@]}"; do
  st="$(dk inspect -f '{{.State.Status}}' "$name" 2>/dev/null)"
  if [[ "$st" == "running" || "$st" == "restarting" ]]; then echo "pulado (agora em execucao): $name"; continue; fi
  dk rm "$name" >/dev/null && echo "container removido: $name" || echo "FALHOU: container $name"
done
for v in "${rm_vols[@]}"; do dk volume rm "$v" >/dev/null 2>&1 && echo "volume removido: $v" || echo "FALHOU/em uso: volume $v"; done
for i in "${rm_imgs[@]}"; do dk image rm "$i" >/dev/null 2>&1 && echo "imagem removida: $i" || echo "FALHOU/em uso: imagem $i"; done
echo; echo "== Depois =="; df -h / | tail -1; dk system df 2>/dev/null
