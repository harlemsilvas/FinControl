#!/usr/bin/env bash
# Detalha, SOMENTE LEITURA, o que ocupa espaco dentro de diretorios que voce indicar
# (maiores subpastas, maiores arquivos e arquivos grandes e antigos).
#
# Uso:   bash detalhar-diretorios-vps.sh /srv/dfe /home/socialbot /home/clp /home/mysql
# Saida: tela + ~/detalhe-espaco-AAAAMMDD-HHMMSS.txt
# Revise antes de compartilhar: os nomes de arquivos de cada diretorio aparecem na saida.
set -u
SUDO="${SUDO-sudo}"
OUT="${OUT:-$HOME/detalhe-espaco-$(date +%Y%m%d-%H%M%S).txt}"
OLD_DAYS="${OLD_DAYS:-180}"
(( $# > 0 )) || { echo "Uso: $0 CAMINHO [CAMINHO...]" >&2; exit 2; }
low() { if command -v ionice >/dev/null 2>&1; then nice -n 19 ionice -c3 "$@"; else nice -n 19 "$@"; fi; }

main() {
  echo "Detalhe de espaco - $(date '+%d/%m/%Y %H:%M:%S') - somente leitura"
  [[ -n "$SUDO" ]] && $SUDO -v 2>/dev/null
  for d in "$@"; do
    printf '\n\n=================== %s ===================\n' "$d"
    if ! $SUDO test -d "$d"; then echo "(nao existe)"; continue; fi
    echo "total: $($SUDO du -sh "$d" 2>/dev/null | cut -f1)   arquivos: $($SUDO find "$d" -xdev -type f 2>/dev/null | wc -l)"
    printf '\n--- maiores subpastas (2 niveis) ---\n'
    low $SUDO du -xh --max-depth=2 "$d" 2>/dev/null | sort -h | tail -15
    printf '\n--- 15 maiores arquivos (tamanho, data, caminho) ---\n'
    low $SUDO find "$d" -xdev -type f -printf '%s %TY-%Tm-%Td %p\n' 2>/dev/null | sort -rn | head -15 | awk '{s=$1; $1=""; printf "%9.1f MB %s\n", s/1048576, $0}'
    printf '\n--- arquivos > 20 MB nao modificados ha mais de %s dias ---\n' "$OLD_DAYS"
    low $SUDO find "$d" -xdev -type f -size +20M -mtime +"$OLD_DAYS" -printf '%s %TY-%Tm-%Td %p\n' 2>/dev/null | sort -rn | head -15 | awk '{s=$1; $1=""; printf "%9.1f MB %s\n", s/1048576, $0}'
    printf '\n--- tipos de arquivo que mais ocupam (extensao: MB) ---\n'
    low $SUDO find "$d" -xdev -type f -printf '%s %f\n' 2>/dev/null | awk '{s=$1; n=$2; sub(/^[0-9]+ /,""); e="(sem ext)"; if (match(n, /\.[A-Za-z0-9]+$/)) e=tolower(substr(n, RSTART)); t[e]+=s} END {for (k in t) printf "%9.1f MB  %s\n", t[k]/1048576, k}' | sort -rn | head -8
  done
  printf '\n\nArquivo salvo em: %s\n' "$OUT"
}
main "$@" 2>&1 | tee "$OUT"
