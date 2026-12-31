# AIPEx: instalação e primeiro uso

Para quem nunca viu o AIPEx. Leva uns 10 minutos. English: [GETTING-STARTED.md](GETTING-STARTED.md). Español: [PRIMEROS-PASOS.md](PRIMEROS-PASOS.md).

**Idioma:** o AIPEx fala português se o seu terminal usa `LANG=pt_BR.UTF-8` (ou `--lang pt`, ou `AIPEX_LANG=pt`); em espanhol com `es...` (veja o PRIMEROS-PASOS); com outro idioma, em inglês. Códigos de erro, comandos e flags são iguais nos três.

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

- Testado no Linux. O macOS deve funcionar, mas não foi testado. Windows: a suíte de testes passa no Windows; alguns recursos não estão disponíveis lá (veja as [notas da 1.0.0](../CHANGELOG.md)).
- **Node 18 ou mais novo** e **git**. Confira: `node --version` e `git --version`.
- Pelo menos um assistente instalado (Claude Code, Codex ou Gemini CLI) se quiser usar de verdade. Para só conhecer, não precisa.

Não há `npm install` de dependências: o AIPEx não usa nenhuma.

## 2. Baixar

```bash
git clone https://github.com/luiz-filipe-perez/aipex
cd aipex
```

O AIPEx mora na pasta `aipex/` dentro do clone. Os comandos abaixo partem da pasta do clone. O `README.md` da raiz do clone é do AIPe; o AIPEx começa em [aipex/README.md](../README.md).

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
- com `--harness claude`, ele **não** instala o plugin sozinho se o comando `claude` não estiver no PATH: imprime os comandos do plugin para você rodar:

```bash
claude plugin marketplace add luiz-filipe-perez/aipex
claude plugin install aipex@aipex --scope user
```

Rodar de novo é seguro: nada é duplicado. A mensagem `AIPe workspace not found (no .aipe/ here)` é normal; o AIPe é opcional.

> Sem `--workspace`, o instalador usa a **pasta atual**. Rode sempre de dentro do seu projeto ou passe `--workspace`, senão ele escreve o `AGENTS.md` onde você estiver.

### Canal estável: instalar uma release, atualizar, voltar

Para o trabalho do dia a dia use uma release marcada (a `main` é desenvolvimento). Precisa de `git`. A release mais nova, ou uma exata com `--ref aipex-v1.0.0`:

```
node aipex/install.mjs --ref latest --workspace ~/meu-projeto --harness codex
```

**Atualizar:** rode o mesmo comando de novo; havendo release mais nova, ela é instalada. Antes de gravar qualquer coisa por cima de uma instalação existente, o AIPEx copia o seu estado (config, limites, registro, diário, aprovações, dicas, pisos aprendidos, manifesto) para `~/.aipex/backups/<data-hora>-from-<versão>/` e guarda as três mais novas. O runtime antigo nunca é sobrescrito: fica ao lado do novo. `aipex --version` diz qual versão e release você usa.

**Voltar:** `node aipex/install.mjs --rollback --workspace ~/meu-projeto --harness codex` (com `--dry-run` para ver antes). Aponta o guarda de pre-commit, o pin do runtime e o atalho `aipex` para o runtime anterior. O seu estado fica como está; acrescente `--with-state` para restaurar também a cópia mais nova (o estado atual é guardado antes). Sem nada anterior, avisa e não grava nada.

**Plugin do Claude:** a forma `claude plugin marketplace add dono/repo#<tag>` fixa o plugin numa tag, e o instalador a imprime assim quando roda de uma release. Rodando de um checkout, segue a branch padrão. Detalhes: [spec 044](../specs/044-safe-updates.md) R13.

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

O instalador do passo 3 já migra a sua pasta pessoal, então num clone novo isto responde `Nothing to do: layout 1 already.` (sem erro). Rode mesmo assim: se aparecer `Layout: migration pending` no `aipex status` ou `LAYOUT_OLD: Run aipex migrate first` no `aipex route`, é isto que resolve.

**Trocar `aipe-*` por `aipex-*` (opcional).** Se a pasta do seu projeto se chama `aipe-<nome>`, `aipex adopt <pasta> --dry-run` lista o que renomeá-la para `aipex-<nome>` mexeria (worktrees, histórico do assistente, menções ao caminho antigo, processos em execução) e não grava nada. `aipex adopt <pasta>` faz a troca, mantém o caminho antigo como link e grava um registro; `aipex adopt --undo <registro>` volta. Feche antes as suas sessões nessa pasta.

## 6. Responder o `init`

O `init` pergunta, para cada assistente encontrado, **como aquela conta é paga**. Nada vem marcado e ele não adivinha. Digite o número da opção:

```bash
aipex init
```

- Rode num terminal de verdade (precisa de uma pessoa; sem terminal ele recusa com `NO_TERMINAL`).
- Ele só pergunta pelos assistentes que **acha na máquina** (o comando `claude`, `codex`, `gemini`… precisa estar no PATH; só a pasta `~/.claude` ou `~/.codex` não basta). Sem nenhum comando no PATH, o `init` grava só a política e pergunta `Save these answers?` sem pergunta de conta; depois disso o `route` não tem conta nenhuma.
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

Logo após o `init`, o `aipex doctor` mostra `LIMITS_STALE` e `CAPACITY_UNKNOWN` como informação e sai com 0: ainda não há leitura de uso, e isso é normal. Não é erro de instalação: é ele dizendo que não sabe quanto você já gastou. Para informar um valor que você leu no painel do assistente: `aipex limits set <conta> --window 5h --used 45`.

## 8. Primeiro uso

**Pedir uma escolha de modelo** (ensaio, não grava nada):

```bash
aipex route --kind docs --dry-run
```

Resposta de exemplo (conta do Claude): `docs -> claude sonnet medium (claude-mid, standard), approval none`. O catálogo que acompanha o AIPEx traz modelos para Claude, Codex e Gemini; com **só** Cursor, Copilot ou Kimi o `route` termina com `CATALOG_GAP` e código 13 (`MODEL_NULL`), e o `aipex doctor` avisa `CATALOG_GAP`. Isso é o esperado até alguém preencher o catálogo (`aipex catalog show|validate`, [README](../README.pt-BR.md)); não é falha da instalação. Os tipos (`--kind`) aceitos: `hard-bug`, `design`, `merge`, `spec-impl`, `polish`, `mechanical`, `docs`, `sweep`, `probe`, `qa`, `review`. Detalhes: [specs/010-router.md](../specs/010-router.md).

**Papéis de sessão** (`aipex-role set|get`) só funcionam em uma pasta com `.aipe/` (o AIPe é opcional); sem ela o comando sai com código 3.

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
| `aipex: unknown option: ...` | Uma opção errada (por exemplo `aipex init --x`) imprime o uso daquele comando. `aipex --help` lista todos os comandos; veja também o [README](../README.pt-BR.md). |
| `claude CLI not found. Run these commands yourself` | Instale o Claude Code ou rode depois os comandos impressos. |
| `LAYOUT_OLD: Run aipex migrate first` | `aipex migrate` na pasta do projeto ([passo 5](#5-preparar-a-pasta-de-trabalho)). |
| `NO_TERMINAL` no `init` | Rode `aipex init` direto num terminal. |
| `NO_ANSWER: No answer was given` | Faltou responder uma pergunta ou digitou algo fora das opções; comece de novo. |
| `NO_CANDIDATE ... HARNESS_UNPROFILED` no `route` | Nenhuma conta foi respondida. Rode `aipex init`. |
| `aipex: command not found` | Faça o [passo 4](#4-colocar-o-comando-aipex-no-path) ou use `node aipex/install.mjs`. |

## 11. Testado em

**Testado em: 2026-12-02, Linux (Ubuntu 24.04 no WSL2), Node v18.20.8 (o mínimo) e v24.16.0.** Testado no Linux. O macOS deve funcionar, mas não foi testado. Windows: a suíte de testes passa no Windows; alguns recursos não estão disponíveis lá (veja as [notas da 1.0.0](../CHANGELOG.md)). Se algo diferir, abra um problema.

Como foi testado: clone novo, cada passo acima em ambiente descartável (`agentop run --rm`, HOME próprio, sem `aipex` no PATH antes do passo 4). Passo a passo, com o que quebrou: [OWNER/INSTALACAO-LIMPA.md](OWNER/INSTALACAO-LIMPA.md). O que **não** foi testado de verdade: `claude plugin marketplace add/install` (precisa da conta e da rede do GitHub; só o ensaio `--dry-run`).

O que ainda confunde (defeitos de produto, em [ATRITOS.md](ATRITOS.md)): sem `--workspace` o instalador escreve na pasta atual (A3, aviso no passo 3); `aipex init` precisa de todas as respostas (A4) e não aceita `--workspace` (A5); `aipex doctor` sai 4 logo após o `init` (A6); o `init --answers --dry-run` não serve para automação (A8).
