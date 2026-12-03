# AIPEx v0.2.0: notas e checklist do dono

Rascunho preparado em 2026-12-02; versão subida para 0.2.0 na branch `w/release` (commit local de versão, **sem tag, release nem publicação**). O PE disse sim ao item 5(a) de [DECISOES](DECISOES.md): tag `aipex-v0.2.0` quando os gates fecharem. Tudo marcado **só com seu sim** espera você.
Fonte dos fatos: [STATUS-AUDIT](../../specs/STATUS-AUDIT.md), [ROADMAP](../../specs/ROADMAP.md), [RELEASE-0.2.0-GATES](../../specs/RELEASE-0.2.0-GATES.md). Lista curta de mudanças: [CHANGELOG](../../CHANGELOG.md). Suas decisões abertas: [DECISOES](DECISOES.md).

## 1. Notas da versão (texto para o GitHub Release)

**AIPEx v0.2.0 (pré-lançamento).** Add-on em cima do AIPe, agora em um fork público do AIPe.

**O que entrou**
- Roteador de modelos (`aipex route`, `status`, catálogo, contas), limites de uso e gasto (`spend`, `use-it`, alertas).
- Orçamento de tokens (`doctor --budget`) e gestão de configuração (`config get/set/unset/validate/undo/reset/import/export`, perfis, pausa).
- Ajustes por projeto (`aipex adjust`), com aprovação humana para texto livre.
- Liderança: Cortex, passagem de bastão, `aipex role assert` (declara e confere o papel ao abrir a sessão), adaptador do Agentistics.
- Aprendizado por resultados (`aipex learn`) e livro de valor líquido (`aipex value`): **desligados por padrão**.
- Pacotes offline para Gemini, Cursor (alfa) e Copilot (alfa) (`aipex package`).
- Trabalho de fork: `UPSTREAM.md`, verificação de contrato com o AIPe, vigia diário de versão nova do AIPe, relatórios de problema (`aipex report`, só imprime).
- Contribuição de volta ao AIPe só local: candidatos por trailer e exportação de patches com filtro de privacidade (`fork-sync candidates`), sem enviar nada.
- Passagem de liderança mais firme: o líder antigo sempre fecha (confere tarefas em segundo plano e o fechamento).
- O fork agora se chama `luiz-filipe-perez/aipex`.
- 1154 testes automáticos passando (Node 24 e Node 18).

**O que ainda é parcial (dito com honestidade)**
- Configuração (012): faltam `config edit`, `reset --all-state`, achados de configuração no `doctor` e `undo` de conta e catálogo.
- `aipex undo` não reverte ajustes (013): ele imprime o comando inverso.
- Nenhum medidor de uso real: todo harness está em `usage: none` (027, 031). Cursor, Copilot e Kimi (alfa) precisam das suas contas.
- Publicação em marketplaces não existe (032). A primeira sincronização real com o AIPe não foi feita (036).
- **Testado só no Linux; não testado no Windows** (decisão G3 do gerente por delegação do PE, 03/12).
- A varredura com a lista privada de nomes de empresa (G5) não rodou aqui: a lista fica fora do repositório.

## 2. Checklist dos gates (G1 a G6)

Todos os gates automáticos rodam num comando só, que **nunca** cria tag, release nem publica:

```bash
cd aipex
agentop run --rm -- node scripts/release-check.mjs --suite
```

Resultado esperado hoje: nenhum `FAIL`; G3, G4 e G6 aparecem como `OWNER`/`SKIPPED`; G5f como `WARN` até a versão ser subida.

| Gate | Estado em 2026-12-02 | O que falta | Comando |
|---|---|---|---|
| G1 suíte | passou (1024 testes, Node 24 e 18) | repetir no commit final, depois de subir a versão | `cd aipex && agentop run --rm -- npm test` (exit 0). Para Node 18: ponha o Node 18 primeiro no `PATH` e rode o mesmo |
| G2 E2E descartável | passou | repetir no commit final | `node aipex/tests/e2e-disposable.mjs` (ou o `release-check`) |
| G3 Windows | **seu**: não rodou; o job `windows` do CI só dá sinal (`continue-on-error`) | você decide: basta o aviso no README ("não testado no Windows") ou exige uma execução real | ver o job no GitHub: `gh run list --workflow aipex-ci.yml` |
| G4 manifesto do plugin | **passou** em 2026-12-02 (`claude plugin validate .` em `aipex/`, avisos informativos) | nada; repetir no commit final | `cd aipex && claude plugin validate .` |
| G5a a G5e higiene | passou (contrato, sincronização, instalação, `git diff --check`, privacidade da árvore e do histórico do fork) | repetir no commit final | `node aipex/scripts/release-check.mjs` |
| G5 lista de nomes de empresa | **seu**: a lista privada fica fora do repositório | rodar a varredura com a sua lista antes de publicar | seu script/lista privada (não está no repositório) |
| G5f versões iguais | **WARN**: README fala em v0.2.0, `package.json` e `plugin.json` dizem 0.1.0 | subir os dois para 0.2.0 (ver seção 3, passo 1). Decisão em [DECISOES](DECISOES.md) item 5 | `node aipex/scripts/release-check.mjs` deve mostrar `PASS G5f` |
| G6 QA independente e aprovação | **seu**: há QA independente do trabalho recente em `qa-reports/`; a aprovação e o nome da tag são seus | seu "sim" por escrito | nenhum |

### Resultado dos gates na branch `w/release` (2026-12-02, versão 0.2.0)

`agentop run --rm -- node scripts/release-check.mjs --suite` → *ready: nenhum gate falhou*. `contract-check` → `contract ok`; `sync-check` → `sync ok`.

| Gate | Resultado |
|---|---|
| G1 suíte | **verde**: 1154 testes, Node 24 e Node 18 (sob `agentop run`, rodados no commit final) |
| G2 E2E descartável | **verde** |
| G3 Windows | **do dono**: não rodou. O README já declara "testada apenas em Linux" |
| G4 `claude plugin validate .` | **passou** em 2026-12-02 (rodado em `aipex/`, com avisos informativos) |
| G5a contrato, G5b sincronização | **verde** |
| G5c saída golden do instalador | **verde** (golden regenerado: só mudou a versão no caminho do runtime e nos hashes) |
| G5d `git diff --check`, G5e privacidade da árvore | **verde** |
| G5f versões iguais | **verde**: `package.json`, `plugin.json` e READMEs em 0.2.0. Varredura de nomes de empresa feita pelo líder em 2026-12-02 (abaixo). A lista privada completa continua sendo do dono |
| G6 QA independente + aprovação + tag | **do dono**: o seu "sim" quando G3, G4 e G5 (nomes) fecharem |

### Atualização de 2026-12-02 (G4 e nomes de empresa)

- **G4:** `claude plugin validate .` rodado em `aipex/` agora: **passou**, com avisos informativos.
- **Nomes de empresa (G5):** varredura feita pelo líder em 2026-12-02 sobre a árvore e o histórico próprios, com os nomes de empresa do dono (não repetidos aqui). Só aparecem como fixture falsa em `aipex/tests/release-check.test.mjs`. Os commits do histórico que citam isso são do AIPe (upstream), não do fork. A lista privada completa do dono continua sendo do dono.
- **Falta só o G3 (Windows)**, que é do dono, mais o "sim" do G6.

**Tag, só quando G3, G4 e a varredura de nomes de empresa estiverem resolvidos** (o PE ou o líder roda; nada disso foi executado):

```bash
git tag -a aipex-v0.2.0 -m "AIPEx v0.2.0"
git push origin aipex-v0.2.0
```

## 3. Passos de publicação (**só com seu sim**)

Atenção ao nome da tag: o fork já tem a tag `v0.2.0`, **que é do AIPe**. Use `aipex-v0.2.0` para não colidir.

1. **Subir a versão** (**já feito** na branch `w/release`; descrição abaixo é o que foi feito). Troque `0.1.0` por `0.2.0` em `aipex/package.json` e em `aipex/.claude-plugin/plugin.json`; passe `[Unreleased]` do `aipex/CHANGELOG.md` para `[0.2.0] - AAAA-MM-DD`. Depois:
   ```bash
   cd aipex && agentop run --rm -- npm test && node scripts/release-check.mjs --suite
   git add -A && git commit -m "chore(aipex): release 0.2.0"
   ```
2. **Só com seu sim, tag anotada:**
   ```bash
   git tag -a aipex-v0.2.0 -m "AIPEx v0.2.0"
   ```
3. **Só com seu sim, enviar para o GitHub** (branch `main` do fork e a tag):
   ```bash
   git push origin main aipex-v0.2.0
   ```
4. **Só com seu sim, criar o release como pré-lançamento** (o `release.yml` herdado do AIPe está travado no repositório do AIPe, então nada publica sozinho). Cole a seção 1 deste arquivo em `notas.md`:
   ```bash
   gh release create aipex-v0.2.0 --prerelease --title "AIPEx v0.2.0" --notes-file notas.md
   ```
5. **Conferir:** `gh release view aipex-v0.2.0` e abrir a página do release.

## 4. Desfazer (rollback)

- **Antes do passo 3 (nada saiu):** `git tag -d aipex-v0.2.0` e `git reset --hard HEAD~1` (só se o commit de versão for o último e você não quiser mantê-lo).
- **Depois do passo 3, só com seu sim:**
  ```bash
  gh release delete aipex-v0.2.0 --yes
  git push origin :refs/tags/aipex-v0.2.0
  git tag -d aipex-v0.2.0
  ```
  Se alguém já instalou, o ideal é **não** reaproveitar o número: suba `0.2.1` com a correção e marque o release ruim como pré-lançamento.
- Nunca use `--force` na `main`.
