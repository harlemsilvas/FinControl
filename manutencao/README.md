# Manutenção da VPS

Rotinas de análise e limpeza do servidor. Regra de ouro: **primeiro medir, depois limpar, item a item**.

## Regras (valem para qualquer script desta pasta)

- Scripts de análise são **somente leitura**. Nada de `rm`, `prune`, `down` ou `docker rm` neles.
- Limpeza só depois de analisar, com backup recente do banco e **um item por vez**, conferindo o que sai.
- **Nunca** usar `docker system prune -a`, `docker volume prune`, `docker compose down -v` nem trocar o
  `data-root` do Docker (ver `NEXT_TASK.md`). Volumes podem conter o banco.
- Não versionar a saída das análises (`analise-espaco-*.txt`): trazem nomes de containers, caminhos e tamanhos.
- Nunca colar `.env`, senhas ou chaves em conversas ou no Git.

## Analisar o espaço

Da sua máquina, copie o script e rode na VPS como `deploy`:

```bash
scp -i ~/.ssh/fincontrol_hostinger manutencao/analisar-espaco-vps.sh deploy@IP_DA_VPS:~/
ssh -i ~/.ssh/fincontrol_hostinger deploy@IP_DA_VPS
bash ~/analisar-espaco-vps.sh
```

- Roda com baixa prioridade (`nice`/`ionice`) para não atrapalhar a produção; a varredura da raiz `/`
  é a parte lenta (use `FAST=1 bash ~/analisar-espaco-vps.sh` para pular).
- Grava `~/analise-espaco-AAAAMMDD-HHMMSS.txt`. Para ler com calma: `less ~/analise-espaco-*.txt`.
- Para compartilhar, copie as seções que interessam (começam com `=== N. ... ===`).

O que ele mostra: uso do disco e de inodes; maiores diretórios; releases da API e do frontend;
backups do banco; uploads e logs do PM2; **XMLs do DFe (quantidade, tamanho e volume por mês)**;
Docker (imagens, containers parados, volumes, cache de build, **tamanho dos logs de cada container**);
maiores tabelas do PostgreSQL; logs do sistema; cache do apt e kernels antigos.

## Detalhar diretórios específicos (somente leitura)

Quando a análise aponta um diretório grande e você quer saber o que tem dentro:

```bash
bash ~/detalhar-diretorios-vps.sh /srv/dfe /home/socialbot
```

Mostra as maiores subpastas, os 15 maiores arquivos (com data), arquivos grandes parados há mais de 180 dias
e os tipos de arquivo que mais ocupam. Revise antes de compartilhar: os nomes dos arquivos aparecem na saída.

## Limpar releases antigas da API (a limpeza de maior ganho)

Cada release em `/opt/fincontrol/releases` ocupa ~270 MB (o `node_modules` vai junto). Este script começa em
**simulação** e só apaga com `--apply` e a palavra `APAGAR` digitada:

```bash
bash ~/limpar-releases-fincontrol.sh                 # simulação: atual + 5 mais recentes são mantidas
bash ~/limpar-releases-fincontrol.sh --keep 8        # outra quantidade
bash ~/limpar-releases-fincontrol.sh --keep 5 --apply
```

Nunca remove a release de `current`; só toca em pastas com nome de SHA dentro de `releases/`; ignora links.
Não mexe em banco, `.env`, backups, uploads nem no frontend. Para voltar a uma release removida seria preciso
fazer um novo deploy do SHA correspondente.

> Desde a v0.5.1 o próprio deploy poda as releases antigas (`deploy/vps/bin/prune-releases`, 6 mais recentes + atual
> + anterior). O script acima fica para limpezas manuais e para outros apps (ex.: DFe).

## Containers Docker de teste sem uso

`limpar-docker-sem-uso.sh` remove, **por nome**, só o que o dono da VPS autorizou: `ballance-*` (container + volumes),
`dfe_staging_*` e `zoho-study-*` (container + volumes + imagens). `paylo-ia-api-1`, `fincontrol_postgres` e qualquer
container em execução ficam de fora. Volume/imagem só saem se nenhum outro container os usa. Não usa `prune` nem `-f`.

```bash
bash ~/limpar-docker-sem-uso.sh            # simulação: lista containers, volumes e imagens
bash ~/limpar-docker-sem-uso.sh --apply    # apaga (pede APAGAR)
```

Antes de aplicar, rode `sudo docker ps -a` e confira a lista. Volumes apagados não voltam.

## Rotação do log do PM2

O log do PM2 (`/opt/fincontrol/.pm2/logs/`) não tem rotação e chegou a ~180 MB. `rotacao-log-pm2.sh` instala
`/etc/logrotate.d/fincontrol-pm2` (gira ao passar de 20 MB, 8 cópias comprimidas, `copytruncate`: sem reiniciar a API).

```bash
bash ~/rotacao-log-pm2.sh                  # simulação: mostra a configuração e valida com logrotate -d
bash ~/rotacao-log-pm2.sh --apply --now    # instala e gira agora
```

## Depois da análise

1. Interpretar a saída e listar o que é seguro liberar, por ordem de risco (do menor para o maior).
2. Executar cada limpeza separadamente, mostrando antes o que será removido.
3. Conferir o espaço (`df -h /`) e a saúde do sistema (`curl -fsS http://127.0.0.1:3102/health/ready`).
4. Registrar o que foi feito e o espaço recuperado.
