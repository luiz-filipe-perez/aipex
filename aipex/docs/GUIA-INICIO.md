# AIPEx: instalação e primeiro uso

Para quem nunca viu o AIPEx. Leva uns 10 minutos. English: [GETTING-STARTED.md](GETTING-STARTED.md).

**O que é:** um complemento que ensina seus assistentes de código (Claude Code, Codex, Gemini…) a trabalhar em equipe: papéis (gerente, líder, worker), escolha de modelo por tarefa e checagens proporcionais ao risco. Ele só escreve em arquivos que você vê (listados abaixo) e se desinstala sozinho.

## Índice

1. [O que você precisa](#1-o-que-você-precisa)
2. [Baixar](#2-baixar)
3. [Instalar](#3-instalar)
4. [Colocar o comando `aipex` no PATH](#4-colocar-o-comando-aipex-no-path)
5. [Preparar a pasta de trabalho](#5-preparar-a-pasta-de-trabalho)
6. [Responder o `init`](#6-responder-o-init)
7. [Conferir que funciona](#7-conferir-que-funciona)
8. [Primeiro uso](#8-primeiro-uso)
9. [Desinstalar](#9-desinstalar)
10. [Problemas comuns](#10-problemas-comuns)
11. [Testado em](#11-testado-em)

## 1. O que você precisa

- Linux ou macOS (no Windows não foi testado).
- **Node 18 ou mais novo** e **git**. Confira: `node --version` e `git --version`.
- Pelo menos um assistente instalado (Claude Code, Codex ou Gemini CLI) se quiser usar de verdade. Para só conhecer, não precisa.

Não há `npm install` de dependências: o AIPEx não usa nenhuma.

## 2. Baixar

```bash
git clone https://github.com/luiz-filipe-perez/aipex
cd aipex
```

O AIPEx mora na pasta `aipex/` dentro do clone. Os comandos abaixo partem da pasta do clone.

## 3. Instalar

Primeiro um ensaio, que não escreve nada:

```bash
node aipex/install.mjs --dry-run --workspace ~/meu-projeto --harness codex
```

Depois de verdade. Escolha o seu assistente em `--harness` (`claude`, `codex`, `gemini`, vários com vírgula, ou `auto` para pegar os que já existem na máquina):

```bash
node aipex/install.mjs --workspace ~/meu-projeto --harness codex
```

O que isso faz, e só isso:

- escreve um bloco entre `<!-- aipex:begin -->` e `<!-- aipex:end -->` em `AGENTS.md` (Codex) ou `GEMINI.md` (Gemini) dentro de `~/meu-projeto`;
- copia o método para `~/.aipex/runtime/<versão>/`;
- se `~/meu-projeto` for um repositório git, adiciona um bloco ao hook `pre-commit` (nunca sobrescreve o que já existe);
- com `--harness claude`, ele **não** instala o plugin sozinho se o comando `claude` não estiver no PATH: imprime os dois comandos para você rodar:

```bash
claude plugin marketplace add luiz-filipe-perez/aipex
claude plugin install aipex@aipex --scope user
```

Rodar de novo é seguro: nada é duplicado. A mensagem `AIPe workspace not found (no .aipe/ here)` é normal; o AIPe é opcional.

> Sem `--workspace`, o instalador usa a **pasta atual**. Rode sempre de dentro do seu projeto ou passe `--workspace`, senão ele escreve o `AGENTS.md` onde você estiver.

## 4. Colocar o comando `aipex` no PATH

Até aqui você usa `node aipex/install.mjs <comando>`. Para digitar só `aipex`:

```bash
npm install -g --prefix ~/.local ./aipex
export PATH="$HOME/.local/bin:$PATH"     # ponha esta linha no ~/.bashrc ou ~/.zshrc
aipex status
```

Isso cria `aipex`, `aipex-role` e `aipex-resolve` em `~/.local/bin`. Se preferir não instalar globalmente, use `node aipex/install.mjs status` no lugar de `aipex status` em tudo abaixo.

## 5. Preparar a pasta de trabalho

Entre no seu projeto (um repositório git) e rode uma vez:

```bash
cd ~/meu-projeto
aipex migrate
```

Sem isso, `aipex status` mostra `Layout: migration pending` e `aipex route` para com `LAYOUT_OLD: Run aipex migrate first`.

## 6. Responder o `init`

O `init` pergunta, para cada assistente encontrado, **como aquela conta é paga**. Nada vem marcado e ele não adivinha. Digite o número da opção:

```bash
aipex init
```

- Rode num terminal de verdade (precisa de uma pessoa; sem terminal ele recusa com `NO_TERMINAL`).
- Responda **todas** as perguntas, uma por assistente. Resposta vazia ou inválida cancela tudo (`NO_ANSWER`, nada é gravado).
- "Não sei" é resposta válida, mas deixa aquela conta fora da escolha de modelo.
- No fim ele mostra a lista de mudanças e pergunta `Save these answers? (y/N)`. Digite `y`.

As respostas ficam em `~/.aipex/accounts.json` e `~/.aipex/policy.json`. Depois mude o que quiser com `aipex init --edit`.

## 7. Conferir que funciona

```bash
aipex status     # "Status: ok" ou "attention" com o motivo
aipex doctor     # lista problemas; "No findings." é o ideal
aipex limits     # uma linha por conta
```

Logo após o `init` é esperado ver avisos `LIMITS_STALE` e `CAPACITY_UNKNOWN` (ainda não há leitura de uso) e `aipex doctor` sair com código 4. Não é erro de instalação: é ele dizendo que não sabe quanto você já gastou. Para informar um valor que você leu no painel do assistente: `aipex limits set <conta> --window 5h --used 45`.

## 8. Primeiro uso

**Pedir uma escolha de modelo** (ensaio, não grava nada):

```bash
aipex route --kind docs --dry-run
```

Resposta de exemplo: `docs -> claude sonnet medium (claude-mid, standard), approval none`. Os tipos (`--kind`) aceitos: `hard-bug`, `design`, `merge`, `spec-impl`, `polish`, `mechanical`, `docs`, `sweep`, `probe`, `qa`, `review`. Detalhes: [specs/010-router.md](../specs/010-router.md).

**Ver e mudar papéis de sessão:**

```bash
aipex-role set --role worker --session minha-sessao
aipex-role get --session minha-sessao
```

**Ler o método** que seus assistentes seguem: [method/README.md](../method/README.md). O bloco no `AGENTS.md` já aponta para ele.

**Ver a configuração valendo agora:** `aipex config show --effective`. Mudar: `aipex config set <chave> <valor>`.

Todo o resto (limites, Cortex, passagem de liderança, gastos) está no [README](../README.pt-BR.md).

## 9. Desinstalar

```bash
node aipex/install.mjs --uninstall --workspace ~/meu-projeto --harness codex
```

Remove só o que foi adicionado: os blocos gerenciados (um `AGENTS.md` que só tinha o bloco é apagado), o bloco do hook e `~/.aipex/runtime/<versão>/`. Suas respostas em `~/.aipex/` ficam; `--uninstall --purge` remove também os arquivos que o instalador escreveu e você não mexeu.

## 10. Problemas comuns

| O que aparece | O que fazer |
|---|---|
| `aipex: unknown option: --help` | Não existe `--help` geral. Uma opção errada (por exemplo `aipex init --x`) imprime o uso daquele comando. A lista de comandos está no [README](../README.pt-BR.md). |
| `claude CLI not found. Run these commands yourself` | Instale o Claude Code ou rode os dois comandos impressos depois. |
| `LAYOUT_OLD: Run aipex migrate first` | `aipex migrate` na pasta do projeto ([passo 5](#5-preparar-a-pasta-de-trabalho)). |
| `NO_TERMINAL` no `init` | Rode `aipex init` direto num terminal. |
| `NO_ANSWER: No answer was given` | Faltou responder uma pergunta ou digitou algo fora das opções; comece de novo. |
| `NO_CANDIDATE ... HARNESS_UNPROFILED` no `route` | Nenhuma conta foi respondida. Rode `aipex init`. |
| `aipex: command not found` | Faça o [passo 4](#4-colocar-o-comando-aipex-no-path) ou use `node aipex/install.mjs`. |

## 11. Testado em

**Testado em: 2026-12-02, Linux (Ubuntu 24.04 no WSL2), Node v24.16.0.** Não testado em macOS nem Windows (os comandos usados são os mesmos; se algo diferir aí, abra um problema).

Como foi testado: clone novo do repositório, cada passo acima rodado em um ambiente descartável (`agentop run --rm`, com HOME próprio, sem tocar no ambiente real). O que **não** foi testado de verdade: `claude plugin marketplace add/install` (precisa da conta e da rede do GitHub; só o ensaio `--dry-run` foi visto) e o `init --answers` com token (precisa de terminal; foi testado o `init` interativo com um pseudo-terminal).

O que quebrou ou confundiu no teste (e o que foi feito):

- `aipex --help` não existe → documentado no passo 10. Defeito de produto: [ATRITOS.md](ATRITOS.md) A1.
- Depois do instalador, `aipex status` diz `migration pending` e o `route` falha → passo 5 (`aipex migrate`). Defeito: A2.
- Sem `--workspace` o instalador escreve na pasta atual (testado a partir de `/`: tentaria gravar `/AGENTS.md`) → aviso no passo 3. Defeito: A3.
- `aipex init` precisa de todas as respostas, e a mensagem `NO_ANSWER` não diz qual faltou → passo 6. Defeito: A4.
- `aipex init --workspace` não existe (só o instalador aceita), e o erro mostra só o uso → o `init` roda dentro da pasta. Defeito: A5.
- `aipex limits` sem contas sai vazio com código 0, sem dizer nada; `aipex doctor` sai 4 logo após o `init` por falta de leitura de uso → passo 7. Defeito: A6.
- `aipex status` continua dizendo `Router: not set up` depois de `init` e `route` funcionando. Defeito: A7.
- `--dry-run` do `init --answers` sem terminal não emite token (`NO_TERMINAL`), então o caminho por arquivo não serve para automação sem pessoa → usar o `init` interativo. Defeito: A8.
