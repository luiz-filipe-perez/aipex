# Teste de instalação em ambiente limpo

Data: 2026-12-02. Origem: clone novo do fork (`git clone` da pasta local, branch `w/clean-install`, commit `630f3b8`) numa pasta temporária. Só o [GUIA-INICIO.md](../GUIA-INICIO.md) foi seguido.
Ambiente: `agentop run --rm` (HOME descartável, sem `agentop` nem `aipex` no PATH), **Node v18.20.8** (o mínimo declarado; PATH apontando para ele) e git 2.43. Projeto de teste: `~/meu-projeto` (git init). Assistente: `codex` (um `codex` falso no PATH, só para o `init` achar a conta). Os mesmos passos já tinham passado no Node 24.16.0.
Limite: a rede e o `claude` real não entraram; `claude plugin marketplace add/install` não foi rodado.

## Passo a passo

| Passo do guia | Resultado | Observação |
|---|---|---|
| 1. `node --version`, `git --version` | ok | v18.20.8 e 2.43.0 |
| 2. `git clone` | ok | feito do worktree local, não do GitHub (o repositório público ainda não existe) |
| 3. `install.mjs --dry-run` | ok, exit 0 | não escreveu nada; mostra `AIPe workspace not found` (normal) |
| 3. `install.mjs` de verdade | ok, exit 0 | criou `AGENTS.md` (bloco `aipex:begin`), `~/.aipex/runtime/0.1.0/`, bloco no `.git/hooks/pre-commit` e migrou o layout do usuário |
| 3. rodar de novo | ok | continua 1 bloco no `AGENTS.md` (idempotente) |
| 4. `npm install -g --prefix ~/.local ./aipex` | ok | "added 1 package"; `aipex status` funciona com o PATH novo |
| 5. `aipex migrate` | ok, **desnecessário** | responde `Nothing to do: layout 1 already.`; o guia dizia que sem ele o `status` mostraria `migration pending` (já não acontece). **Corrigido no guia.** |
| 6. `aipex init` (pseudo-terminal) | ok com 1 pegadinha | só pergunta pelos assistentes que **acha** (só o comando no PATH; a pasta `~/.codex` etc. não conta). Sem nenhum, vira só "política" e nenhuma conta. **Corrigido no guia.** `Save these answers? (y/N)` com `1` cancela (`NOT_CONFIRMED`, exit 5): tem que ser `y` |
| 7. `status`, `doctor`, `limits` | como o guia diz, mais um aviso | depois do `init`: `LIMITS_STALE`, `doctor` exit 4, e **três `CATALOG_GAP`** (não citados no guia). **Corrigido no guia.** |
| 8. `aipex route --kind docs --dry-run` | **falha com só Codex**: `CATALOG_GAP`, `codex-mid: MODEL_NULL`, exit 13 | o catálogo que acompanha o AIPEx só tem modelos para o Claude. O exemplo do guia (`claude sonnet medium`) só vale com conta Claude. **Guia corrigido; defeito de produto A13.** |
| 8. `aipex-role set/get` | ok | grava e lê a sessão |
| 9. `install.mjs --uninstall` | ok, exit 0 | apagou `AGENTS.md` (só tinha o bloco), o bloco do hook e `runtime/0.1.0`; `~/.aipex/` (respostas) ficou, como o guia diz |
| 10. `aipex --help` | **existe agora** | o guia/ATRITOS antigos diziam `unknown option`; o código mudou (A1 resolvido). A2 também (o instalador migra). |

## O que quebrou ou confundiu (e destino)

1. Passo 5 e a nota de `migration pending` estavam velhos → texto do guia corrigido.
2. `route` só funciona com o Claude no catálogo padrão → texto do guia corrigido; defeito de produto **A13** em [ATRITOS.md](../ATRITOS.md).
3. `init` sem nenhum assistente achado não pergunta nada de conta → texto do guia corrigido.
4. Continuam valendo: A3 (sem `--workspace` escreve na pasta atual, visto de novo num ensaio numa pasta vazia, sem aviso), A4/A5 (`init` não aceita `--workspace`, só imprime o uso), A6 (`doctor` sai 4 após o `init`), A7 (`status` mantém `Router: not set up`), A9.

## Não coberto

- `claude plugin ...` e a rede (precisam das contas do dono).
- macOS e Windows.
- Um `route` com sucesso (exige conta Claude no catálogo).
