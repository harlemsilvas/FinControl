# Instrucoes para agentes de desenvolvimento

Este projeto usa IA como par de engenharia, nao como gerador automatico sem
revisao. Siga uma abordagem inspirada em Andrej Karpathy: especificar bem,
fazer mudancas cirurgicas, revisar diffs, rodar validacoes e preservar o
controle humano.

## Ordem obrigatoria de leitura

Antes de qualquer analise ou alteracao, leia integralmente, nesta ordem:

1. `AI_CONTEXT.md`
2. `PROJECT_STATUS.md`
3. `NEXT_TASK.md`
4. `AGENTS.md`
5. `README.md`
6. documentos relevantes em `docs/`
7. migrations relevantes em `database/migrations/`

## Regras obrigatorias do FinControl

- Preserve as decisoes funcionais e arquiteturais aprovadas em `PROJECT_STATUS.md`.
- Preserve a memoria estrutural registrada em `AI_CONTEXT.md`.
- Use `NEXT_TASK.md` como ponteiro principal da tarefa ativa.
- Nao reinicie o projeto do zero.
- Nao antecipe fases sem decisao explicita.
- Nao abandone arquivos `FUTURE-*`, backlog, checklist ou planos vivos.
- Migrations aplicadas sao imutaveis; correcoes devem ser novas migrations.
- Nao crie objetos de aplicacao no schema PostgreSQL `public`.
- Mantenha codigo e arquivos de desenvolvimento no Debian nativo.
- Use Docker Engine/Compose no Debian para o PostgreSQL local.
- Documente decisoes, validacoes e desvios relevantes.

## Integracao com o DFe-SEFAZ Enhanced (conector de NF-e de entrada)

- O conector faz parte deste projeto: `apps/api/src/domains/integrations/` (`dfe-api-client.ts`,
  `dfe-sync-service.ts`, `dfe-sync-scheduler.ts`, `dfe-sync-schedule.ts`, `nfe-xml-parser.ts`).
  Documento: `docs/DFE-API-CONNECTOR.md`. Cursor: `integracoes.dfe_sync_cursors` (migration `202610311900`).
- Fluxo: pull. O FinControl le a API `/api/integracao/v1` do DFe pela rede interna (`DFE_API_BASE_URL`,
  chave `DFE_API_KEY`) e grava `procNFe` de entrada em `xml_imports` com `import_source='DFE_API'`,
  status RECEIVED, **sem gerar conta a pagar**. Desligado por padrao (`DFE_SYNC_ENABLED`).
- A coleta fiscal (SEFAZ, certificados, NSU) pertence ao repositorio `dfe-sefaz-enhanced`. Nao implemente
  consulta a SEFAZ aqui nem altere o contrato da API do DFe sem alinhar os dois projetos
  (contrato: `docs/API-INTEGRACAO-NFE.md` naquele repositorio).
- Preserve: cursor por NSU que nunca retrocede, deduplicacao por chave, espera sem pular nota quando o XML
  ainda nao esta disponivel, e a ausencia de segredos em logs e `last_error`. Nunca registre a chave da API.
- Ao alterar o conector, atualize `docs/DFE-API-CONNECTOR.md` e a secao correspondente de `PROJECT_STATUS.md`.

## Modo de trabalho com IA

- Pense antes de codar.
- Declare premissas importantes.
- Se houver ambiguidade relevante, pergunte antes de alterar.
- Prefira a menor mudanca que resolve o problema.
- Nao faca refatoracoes oportunistas.
- Nao "melhore" codigo adjacente sem necessidade.
- Todo diff deve ter relacao direta com a solicitacao.
- Em sistema financeiro, nunca aceite mudanca sem validacao.
- Revise erros, logs e sintomas antes de propor solucao.
- Quando possivel, reproduza o problema antes de corrigir.
- Apos corrigir, rode validacoes focadas.
- Rode `./Checar_alteracao.sh` apenas quando o pacote estiver completo ou quando solicitado.

## Seguranca de alteracoes

- Nunca reverta mudancas do usuario sem autorizacao.
- Nunca use comandos destrutivos como `git reset --hard` ou `git checkout --` sem pedido explicito.
- Nao altere migrations antigas ja aplicadas.
- Nao faca commit de `.env`, credenciais, artefatos locais, `.venv`, `.vscode` ou arquivos nao relacionados.
- Antes de commit, confira `git status` e selecione apenas arquivos do pacote.

## Criterio de conclusao

Uma tarefa so esta concluida quando:

- o problema foi corrigido ou a limitacao foi explicada;
- validacoes relevantes foram executadas;
- documentacao viva foi atualizada quando houver mudanca de estado;
- proximos passos ficaram claros em `NEXT_TASK.md`;
- o usuario consegue retomar o projeto sem perda de contexto.

## Continuidade curta e histórico pesquisável

- Mantenha NEXT_TASK.md e PROJECT_STATUS.md curtos, preferencialmente até 80
  linhas cada: tarefa ativa, estado atual, validações, bloqueios e próximos passos.
- AI_CONTEXT.md guarda decisões estruturais permanentes.
- Mova registros históricos para trechos por assunto em docs/history/, com
  índice e links. Preserve o conteúdo anterior; não descarte planos vivos,
  backlog ou documentos FUTURE.
- Consulte o histórico por grep/rg conforme o assunto; não leia todo o arquivo
  histórico na retomada. Histórico não substitui o estado atual dos arquivos-raiz.
- Ao encerrar, atualize os ponteiros e evidências necessários para outro agente
  continuar sem depender deste chat.