<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg"><img src="assets/logo.svg" alt="AIPEx" height="56"></picture></p>

English: [README.md](README.md)

# AIPEx (AIPE eXtended)

O AIPEx é um derivado do [AIPe](https://github.com/blpsoares/aipe) (AI Product Engineer) e vive no fork que traz a árvore do próprio AIPe na raiz (veja [UPSTREAM.md](../UPSTREAM.md)). Ele se instala como complemento e sobrevive ao `aipe upgrade`.
O AIPe é opcional: o AIPEx também instala e roda sozinho. Sem o AIPe, ele só não tem a pasta de política `.aipe/` para ler; com o AIPe presente, lê essa pasta e nunca escreve nela. O que o AIPe acrescenta quando presente: onboarding do workspace, jornadas, especialistas por repositório, o painel e o console web.

> Status: versão 1.0.

## Propriedade

Este é um projeto pessoal de código aberto de Luiz Filipe Perez, sob licença MIT
desde o primeiro commit. Ele não pertence a nenhum empregador nem é afiliado a ele,
mesmo quando usado dentro do workspace de um empregador. Nenhum dado de cliente, nome
de repositório corporativo ou detalhe interno pertence a este repositório.

## Origem e autoria

O AIPEx é uma obra derivada, feita em cima do [AIPe](https://github.com/blpsoares/aipe),
criado pelo Bryan (blpsoares) e publicado sob licença MIT. O AIPe continua sendo a base
oficial. O AIPEx acrescenta o roteador, o orçamento de tokens, o Cortex, a passagem de
liderança e as demais peças descritas em `specs/`, escritas por Luiz Filipe Perez. A
autoria é mista: veja [NOTICE](NOTICE) e [LICENSE](LICENSE). O AIPEx usa a licença MIT,
a mesma do AIPe, para que um projeto possa adotar as melhorias do outro.

## Idiomas

O inglês é a base. As mensagens da CLI e os guias de início também existem em espanhol e em português
do Brasil, e este README em português ([spec 043](specs/043-three-languages.md)). O idioma vem de
`--lang en|es|pt`, de `AIPEX_LANG` ou do locale do terminal. As specs e os documentos do método não são traduzidos.

Pontos de entrada da documentação: [AGENTS.md](AGENTS.md) e [specs/README.md](specs/README.md).

## Instalação

Sem `aipex` no seu PATH? O instalador só cria um com `--install` (abaixo). Rode `node <pasta>/install.mjs --help` para ver a lista de comandos e a linha exata para rodar ou criar um alias (`aipex --help` depois do alias). Checagem antes de um release: `aipex release-check`.

**Primeira vez?** Siga o [guia de instalação e primeiro uso](docs/GUIA-INICIO.md) (English: [Getting started](docs/GETTING-STARTED.md); Español: [primeros pasos](docs/PRIMEROS-PASOS.md)).

Requer Node 18 ou superior. Testado no Linux. O macOS deve funcionar, mas não foi testado. Windows: a suíte de testes passa no Windows; alguns recursos não estão disponíveis lá (veja as [notas da 1.0.0](CHANGELOG.md)).

**Canal estável (recomendado para o dia a dia): uma release marcada.** A `main` é desenvolvimento; a release é o que foi testado, inclusive a atualização a partir da anterior. Instale ou atualize para a release mais nova com um comando (precisa de `git`):

```
node aipex/install.mjs --ref latest --workspace /path/to/your/workspace --harness claude,codex,gemini
```

`--ref aipex-v1.0.0` instala exatamente essa release. Antes de gravar qualquer coisa por cima de uma instalação existente, copia o seu estado para `~/.aipex/backups/<data-hora>-from-<versão>/` (guarda as três mais novas). Para voltar: `node aipex/install.mjs --rollback` (com `--dry-run` para ver antes, `--with-state` para restaurar também o estado guardado). Um segundo `--rollback --with-state` restaura de novo essa cópia; o estado de antes do rollback fica na pasta `-rollback-from-` ao lado dela em `backups/` (copie os arquivos de volta à mão se precisar). `aipex --version` diz qual versão e release você usa. Spec [044](specs/044-safe-updates.md).

**Claude Code** (plugin, para todo o usuário):

```
claude plugin marketplace add luiz-filipe-perez/aipex
claude plugin install aipex@aipex --scope user
```

Use `--scope project` para compartilhar com um time (faça commit de `.claude/settings.json`
com `extraKnownMarketplaces` e `enabledPlugins`).

**Qualquer harness, a partir de um clone** (também adiciona o ponteiro do método ao `AGENTS.md`
ou `GEMINI.md` e a guarda de pares ao hook `pre-commit` do repositório):

```
git clone https://github.com/luiz-filipe-perez/aipex
node aipex/install.mjs --workspace /path/to/your/workspace --harness claude,codex,gemini
```

Acrescente `--install` para também colocar um comando `aipex` em `~/.local/bin` (ele imprime `PATH: ok` ou a linha a adicionar; nunca edita o perfil do seu shell). `--uninstall` o remove (veja abaixo quando outros assistentes ainda o usam).
Opções: `--dry-run` (não escreve nada), `--uninstall` (remove apenas o que foi adicionado),
`--uninstall --purge` (veja abaixo), `--lang en|es|pt`, `--scope user|project`,
`--workspace <dir>`, `--harness claude,codex,gemini` (padrão `claude`; `--harness auto` escolhe cada harness
cuja CLI está no `PATH` ou cuja pasta `~/.<nome>` ou `.<nome>` do workspace existe, diz por quê, e
sai com código 2 se não achar nenhum).
Uma opção desconhecida para o instalador com código de saída 2. Codex e Antigravity leem
`AGENTS.md` (`--harness codex`); Gemini CLI lê `GEMINI.md` (`--harness gemini`).
**Alfa:** Cursor, Copilot e Kimi (`--harness cursor|copilot|kimi`, `aipex package cursor|copilot`) ainda não foram testados numa instalação real e não têm medidor de uso; o instalador avisa. Claude, Codex e Gemini são os testados.
Executar novamente é seguro: blocos gerenciados (`<!-- aipex:begin -->` ... `<!-- aipex:end -->`)
são substituídos, nunca duplicados. Um git hook existente recebe a adição, nunca é sobrescrito,
e uma segunda execução não muda nenhum arquivo.

Desinstalar:

- `--uninstall` remove os blocos gerenciados, o bloco do git hook e o
  `~/.aipex/runtime/<version>/` desta versão (só os arquivos que o manifesto dele lista).
  Mantém `.aipex/` e o resto de `~/.aipex/`, e avisa que o `config.json` foi mantido.
- `--uninstall --harness <h>` remove só o que é daquele assistente. O comando `aipex`, o runtime e o guard do pre-commit ficam enquanto outro assistente (o plugin do Claude Code conta) ainda os usa; `--keep-shared` os mantém de qualquer jeito.
- `--uninstall --purge` também remove os arquivos listados em `.aipex/manifest.json` cujo
  hash ainda é o que o instalador gravou (inclusive um `config.json` não editado), depois o
  manifesto e as pastas que ficaram vazias. Um arquivo editado é mantido e avisado;
  `journal.jsonl`, `accounts.json` e o que o manifesto não lista nunca são removidos.

### Migração de layout

`aipex migrate` (ou `node install.mjs migrate`) leva o workspace e a pasta do usuário ao
layout 1 (`specs/015-state-paths-migration.md`). O instalador também a executa. Um workspace
da fase 1 só ganha `layout.json` e `.aipex/.gitignore`. Estado deixado por desenhos antigos
dentro da pasta do AIPe é copiado, nunca movido, e a pasta do AIPe fica idêntica byte a byte.

| Opção | Efeito |
|---|---|
| `--dry-run` | mostra o plano, não grava nada |
| `--layer workspace\|user` | migra só uma das árvores |
| `--rollback <id>` | desfaz uma execução; arquivos editados depois são mantidos e avisados |
| `--remove-legacy --yes` | apaga as pastas legadas depois de uma migração sem conflito |
| `--workspace <dir>`, `--lang en\|es\|pt` | como no instalador |

Códigos de saída: 0 feito ou nada a fazer, 2 uso, 3 conflito (o destino é mantido e os dois
hashes aparecem) ou layout mais novo que esta versão, 5 `--remove-legacy` sem `--yes`,
8 ainda não migrado, 9 outra migração está com a trava.

### Trocar uma pasta `aipe-*` por `aipex-*`

Se a sua pasta de trabalho se chama `aipe-<nome>` e você quer `aipex-<nome>` (spec [045](specs/045-adopt-folder.md)), rode antes `aipex adopt <pasta> --dry-run`: ele lista, sem gravar nada, o move, os worktrees do git fora da pasta, as pastas de histórico e as chaves de configuração do assistente, as menções ao caminho antigo e qualquer processo ainda dentro. Depois `aipex adopt <pasta>` renomeia, deixa um link no caminho antigo (os scripts continuam funcionando), repara os worktrees, renomeia o histórico e grava um registro; `aipex adopt --undo <registro>` desfaz tudo. Feche antes as suas sessões nessa pasta. O instalador só sugere isto; nunca faz. A `.aipe/` da pasta não é tocada.

### Configuração efetiva

Para mudar depois do setup (`specs/012-config-management.md`): `aipex config set <chave> <valor>` (`--dry-run`,
`--layer workspace`, `--expires 2h`), `aipex explain <chave>`, `aipex history`, `aipex undo`,
`aipex profile list|use|diff|create`, `aipex export`, `aipex overrides list|cancel|extend`, ou peça em linguagem
comum (skill `config-chat`). Uma mudança que aumenta gasto ou liberdade precisa do seu sim num terminal. Também
há `config get|unset|validate|migrate`, `import`, `reset [--all-state]` e `doctor --fix-safe`. Não existem, por decisão:
`config edit` e o editor do `profile create`.

`aipex config show --effective [--json]` (ou `node install.mjs config show --effective`)
mostra a configuração que todos os comandos do AIPEx e o roteador leem
(`specs/016-effective-config.md`): os padrões do preset, depois os seus arquivos em
`~/.aipex/`, depois os arquivos `.aipex/` do workspace (que só podem apertar valores de
risco), depois as variáveis `AIPEX_*` e as sobreposições temporárias ativas. Cada chave mostra
a camada de onde veio. `--json` devolve `{ ok, command, data, warnings, errors, needsApproval, schemaVersion }`
com o objeto de `schemas/effective.schema.json` em `data`. A forma de cobrança de uma conta vem
só da sua resposta em `~/.aipex/accounts.json` (senão fica `unknown`); o tamanho do plano vem de
`capacityUnits` em `~/.aipex/plans.json`. Códigos de saída: 0 ok, 2 uso, 3 arquivo ou valor
inválido (nada é montado). `--workspace <dir>` e `--lang en|es|pt` como acima.

### Limites de uso

`aipex limits [--harness h] [--account a] [--no-probe] [--json]` mostra uma linha por conta, por
exemplo `team plan codex: 38% left in 5h = 1.9 of 5 units (agentistics, 7 min ago) · clear`
(`specs/017-usage-limits.md`). Cada leitura vem de uma só fonte, em ordem fixa: Agentistics, um
comando leitor que você declarou em `~/.aipex/config.json` (`limits.cli.<harness>.command`, sem
shell, 5 s, pulado por `--no-probe`; ele imprime um item de plan-limits em JSON), uma leitura que
você digitou, e por último o registro. Leitura velha só aperta a resposta; janela que já reiniciou
é descartada. Os freios contam capacidade, não só porcentagem: sobrar 0,30 de um plano base reduz o
ritmo e sobrar 0,15 roda no formato mínimo (uma frente, uma classe abaixo), então um plano de 5 unidades
freia em 94% e 97%, nunca acima de 99%. O AIPEx desacelera perto do teto e nunca para sozinho (decisão do dono
em 2026-11-25). `aipex limits ingest --origin agentistics|cli [-|arquivo]` guarda leituras
(entrada inválida sai com 3 e não guarda nada), `aipex limits set <conta> --window 5h --used 45
[--reset <hora>]` guarda uma que você leu, `aipex limits clear <conta> [--origin o]` remove. O estado
fica só em `~/.aipex/state/limits.json`, com ids de conta em hash. Tamanho do plano e forma de
cobrança vêm das suas respostas, nunca de uma leitura. `aipex doctor [--json]` relata
`LIMITS_STALE`, `ACCOUNT_UNMAPPED`, `PRICE_INVERSION_AHEAD` e `CAPACITY_UNKNOWN` (sai com 4 num aviso; logo depois do `init`, sem leitura ainda, `LIMITS_STALE` e `CAPACITY_UNKNOWN` são só informação).

### Ajustes do projeto

`aipex adjust add|list|show|edit|pause|resume|remove|promote|approve` guarda hábitos curtos e visíveis do projeto ("use pnpm") em `.aipex/adjustments.local.md` (seu, fora do git) ou `.aipex/adjustments.md` (do time, toda escrita exige um sim humano). Só uma regra de um `--kind` fechado (`tone|format|language|naming|commit-style|docs-style|package-manager`), em palavras simples, é salva sem sim; qualquer outro texto livre exige o sim. As regras ativas chegam à sessão como linhas `id: regra` (até 15, 1.000 caracteres), e só depois que a sua própria aprovação estiver no seu journal de usuário: item do time aparece como "aguardando seu sim" até `aipex adjust approve <id>`. Toda mudança é registrada no journal; regra que é comando, segredo, chave de configuração ou desligamento silencioso de checagem é recusada. A skill `adjust-chat` conduz isso na conversa. Spec 013.

### Roteador de modelos

`aipex route --kind <k> [--signals s,s] [--harness h] [--reason "<texto>"] [--dry-run] [--json]` escolhe
assistente, conta, modelo e esforço para um worker (`specs/010-router.md`, fatia F1). Lê só a sua configuração
efetiva, o catálogo e os limites de uso, nunca adivinha como uma conta é cobrada e sempre diz um modelo: sai
com 0 para despachar com `launch`; 10 precisa de um sim (`aipex route approve --id <id> --quote "<palavras da
pessoa>"`; quem aprova uma conta da empresa confirma com um token que só aparece no terminal) ou de um motivo
escrito; 12 pergunta como a conta é cobrada; 13 é uma lacuna do catálogo. Cada decisão vira uma linha em
`.aipex/router/ledger.jsonl` (sem cobrança, rótulo ou caminho; `--dry-run` não escreve nada). Liderança não é
roteada. `aipex catalog show|validate` lê o catálogo de fábrica somado a `~/.aipex/catalog.json` (preços com
data, nunca uma ordem guardada); `aipex catalog refresh [--review]` lista o que os CLIs instalados informam (modelos novos,
removidos, com preço novo) sem mexer na política, e `aipex catalog apply <review-id>` grava pelo diário, com token de aprovação
humana quando há modelo novo (spec 012 §6.3); os modelos de fábrica são apelidos que o assistente documenta, senão `null`
até você preencher. No Claude Code um hook PreToolUse recusa subagente ou abertura de assistente sem modelo
explícito; os outros assistentes recebem uma linha no bloco de instruções. A guarda liga sozinha depois do
onboarding: até uma conta ter a cobrança conhecida, ela deixa toda chamada passar. `aipex doctor` também relata
`CATALOG_GAP`. Também relata `LEGACY_PATH_PRESENT` (aviso simples, com o comando para apagar a pasta antiga) e `STRAY_USER_ROLES` (uma pasta `roles/` que o AIPEx nunca lê). Só aviso simples sai com 0.

Freios e mix (fatia F2): o `aipex route` lê a faixa de cada conta no `aipex limits`. Conta em `minimum`
fica depois das outras e roda uma frente por vez, uma classe abaixo (`decelerate` na decisão); com todas apertadas,
roda a menos apertada. Conta bloqueada pelo provedor (`blocked`) não recebe trabalho. Em `limit` (ou sem leitura, `unknown`) ela fica depois de uma conta livre e deixa
de receber quando `--parallel-live <n>` chega ao `maxFronts` do freio. A conta do coordenador (`--coordinator`,
senão `policy.leadership`) só recebe workers enquanto está livre, a não ser que seja a última que sobrou
(`LEADER_RESERVE_LAST`). Uma faixa de modelo acima da sua parte em `policy.mix` vai para o fim, um assistente no
teto de `policy.caps.spend` sai da lista. Quando não sobra nada o `route` sai com 11 e `brake`: espere, mantenha a
unidade na fila e roteie de novo quando uma frente liberar ou em `brake.until`; ele só sai com 14 por ordem sua
(`aipex pause` liga `policy.pause` na sua política de usuário e `aipex resume` desliga, ou todas as contas no seu teto de gasto). Quando um worker termina, registre o gasto com `aipex route outcome --id <id> --result ok|retry|failed
[--qa pass|reject] [--tokens n] [--minutes n] [--cost x]`. Essas linhas alimentam o mix, os tetos de gasto e a
origem `ledger` do `aipex limits` (estimada, e cega ao que foi roteado fora deste workspace).
Escalada e QA (fatia F3): depois de uma tentativa que falhou, roteie a próxima com `aipex route --prev <id>` e,
se souber o motivo, `--last-failure qa-reject|self-report-stuck|tests-red-after-fix|wrong-scope|rate-limited`.
Sem motivo, `--attempt <n>` conta as tentativas; um resultado com `--qa reject` vale como `qa-reject`. Uma falha
sobe um degrau (o próximo esforço, depois o próximo modelo) e nunca pula uma aprovação. `wrong-scope` fica no mesmo
degrau e pede um novo brief; `rate-limited` vai para outro assistente no mesmo nível. Depois de
`policy.escalation.maxStepsUp` degraus o `route` sai com 10 `ESCALATION_EXHAUSTED`: duas tentativas, depois
entregue como está e o dono decide. Cada decisão diz o próximo degrau em `next`, e a que precisa de QA traz
`qa.suggested`, uma rota de QA em outro modelo. Sem outro modelo, a rota de QA sai com 13 `QA_NO_OTHER_MODEL`,
nunca um QA no mesmo modelo.
Córtex (spec 023): um leader ou manager faz uma pergunta difícil com `aipex cortex open --question "<p>" --trigger T1..T6`
(`--kind <k>` com T5, `--context <ptr>` até 10, `--drafts none|spec|plan`, `--budget-tokens n`, `--repo r`, `--away`).
Ele roteia uma consulta só de leitura, de preferência em outro provedor, grava `.aipex/cortex/<id>/brief.md` e mostra como abrir.
Por padrão vale um Córtex ativo por coordenador e 8 por árvore de manager (passou disso, só o seu sim abre mais um, nunca com você ausente). Um a mais precisa do manager ativo
(`aipex cortex approve --id <id> --by-manager <sessão>`) ou do seu sim entre aspas (`--quote`). Um modelo mais pesado
que o do leader pede o sim uma vez por sessão (`cortex.approval: ask-first`). O teto diário de tokens pergunta uma vez
a cada orçamento do dia. Uma consulta travada guarda o id: aprove e rode `aipex cortex open --id <id>`. Com você
ausente nada é perguntado: passou do limite, espera (saída 11); no teto diário a consulta abre desacelerada (uma
classe abaixo, metade do orçamento, uma ativa). `aipex cortex close --id <id> [--result adopted|partial|discarded|aborted]
[--tokens n] [--report -]` confere os seis títulos do relatório e avisa de arquivos mudados fora da pasta da consulta
(`CORTEX_WROTE_CODE`). `aipex cortex status` mostra consultas ativas, gasto, o aviso de uso e as últimas aprovações (vista temporária).
`aipex cortex hire (--repo r | --general) --name <nome>` cria uma persona do Córtex. A sessão que pediu não aprova a
própria consulta (`CORTEX_SELF_APPROVE`). O `close` recusa mais de 3 rascunhos (`CORTEX_DRAFTS_LIMIT`).
`aipex cortex adopt --id <id> --draft <nome> --to <caminho>` copia um rascunho para um caminho novo no workspace (o commit é seu).
`aipex cortex prune --older-than <dias> [--dry-run]` apaga as pastas de consultas fechadas há tanto tempo, nunca uma ativa ou pendente.
Codex e Gemini vêm com modelos; Cursor, Copilot e Kimi vêm com `model: null`, então para eles `aipex doctor` acusa `CATALOG_GAP` e `aipex route` sai com 13 até você preencher os modelos em `~/.aipex/catalog.json`.

### Primeira execução

`aipex init` faz uma pergunta por assistente encontrado nesta máquina: como aquela conta é paga (e, se for assinatura,
qual plano; os planos que o AIPEx conhece aparecem como opções). Nenhuma opção vem marcada e nada é deduzido do nome do
assistente, de uma chave, de uma variável de ambiente ou de um arquivo; "Não sei" é resposta válida e mantém a conta
fora do roteamento até você responder. O caminho rápido grava o perfil `moderate`, a liderança no modelo mais forte do
assistente que roda o `init` e as respostas (com quem e quando). `aipex init --full` faz as dez perguntas de
`specs/010-router.md` §4.2; `--only <seção>` (`harnesses`, `accounts`, `leadership`, `profile`, `permissiveness`,
`caps`, `approvers`, `mix`) ou `--edit` perguntam de novo com os seus valores como padrão e mantêm o que você editou
à mão ("mantido (sua edição)"). `aipex account add --id <id>` ou `--harness <h>` adiciona ou responde uma conta (a
pergunta de saída 12 do `aipex route` cita este comando). Tudo vai para a sua pasta de usuário como uma mudança no
diário (`via: init`); a pasta do projeto nunca é escrita. `aipex init --answers <arquivo> --dry-run` confere um arquivo
de respostas e escreve um token de uso único só no seu terminal; `AIPEX_HUMAN_APPROVAL=<token> aipex init --answers
<arquivo>` aplica. Sem token válido nada é gravado (saída 5). Hoje o `init` sem terminal recusa. (Decidido pelo PE em 02/12 (sim): `--dry-run` só leitura e `aipex init --answers-template` funcionam sem terminal; o `init` real sem terminal continua recusando.)
`aipex pause [--reason "<palavras>"]` e `aipex resume` são a sua ordem de parar: pedem o seu sim num terminal (ou aceitam o
mesmo token, com `--dry-run` antes), gravam `policy.pause` na sua pasta de usuário como uma mudança com diário (`via: pause`)
e são recusados com saída 5 `OWNER_ORDER_REQUIRED` quando nenhuma pessoa responde. O seu sim é pedido e registrado no diário, então um agente que respeita o contrato não
pausa nem retoma sozinho; isto não é uma trava contra um agente que emule um terminal.

### Onde ficam os arquivos

- O instalador copia `scripts/` e `method/` para `~/.aipex/runtime/<version>/`
  (Windows: `%USERPROFILE%\.aipex\runtime\<version>\`). O git hook e o bloco de
  `AGENTS.md` apontam para lá, nunca para um clone ou cache do npx. O hook se ignora
  com um aviso se essa pasta não existir mais. `AIPEX_HOME` sobrescreve `~/.aipex`.
- O git hook vai apenas para a pasta de hooks do próprio repositório. Se `core.hooksPath`
  vier da configuração global ou do sistema do git (ou apontar para fora do repositório), o
  instalador não toca nele e imprime a linha única para você adicionar manualmente. Com o husky v9,
  o bloco vai para `.husky/pre-commit`. Se o hook existente tiver um `exit` ou `exec` de nível
  superior, o bloco é inserido antes dele.
- O estado do workspace fica em `<workspace>/.aipex/` (papéis, `config.json` com `pairs`,
  `workspace.json`, `layout.json`, `manifest.json` e um `.gitignore` para as pastas só locais,
  como `roles/`). Ele é criado apenas quando `.aipe/` já existe. O AIPEx lê `.aipe/` (a pasta do AIPe) e nunca
  escreve lá. A lista completa de arquivos e responsáveis, além da migração de layouts
  anteriores, está em `specs/015-state-paths-migration.md`.
- A configuração do usuário fica em `~/.aipex/config.json` e nunca é lida de um workspace:
  - `liveSessionsCommand`: um array argv, por exemplo `["my-tool", "list-live"]`, que imprime
    os ids das sessões ativas. Roda sem shell, para o `roster` e o contexto da sessão. Sem ele, o AIPEx
    consulta `agentop session ls --json` (5 s, só leitura), a menos que `agentistics.mode` seja `off`.
  - `sessionIdEnv`: nomes de variáveis de ambiente que guardam o id da sessão (vazio por padrão).

### Id da sessão

`aipex-role` precisa do id da sessão. Em ordem: `--session <id>`, `AIPEX_SESSION_ID`,
as variáveis nomeadas em `sessionIdEnv`, o `session_id` que o hook do Claude Code recebe e `AGENTOP_MANAGED_ID`.
O contexto de início da sessão imprime o id que encontrou, então a própria sessão pode passar `--session`.

### Papéis, tarefa e passagem

`aipex-role set --role manager|leader|worker|cortex` também aceita `--task <id>` e `--handoff <caminho relativo ao workspace>`.
Um `cortex` exige `--superior <sessão leader ou manager>` e `--consult-id <id>`. `aipex-role inherit --session NOVA --from ANTIGA`
muda só os registros de papel locais e imprime um documento JSON (`handoff`, `local[]`, `subordinates[]`); repetir
não muda nada. Saída 5 significa que o PE decide (`ALREADY_INHERITED`, `SUCCESSOR_HAS_ROLE`); `--transport`, `--status`
e `--ack` saem com 2 `ADAPTER_ONLY`. Os passos seguintes estão em `method/leadership-handoff.md`.
Com o Agentistics, `aipex agentistics handoff --session NOVA --from ANTIGA` roda esse `inherit` e imprime o plano de
passos (`steps[]`, `next`, `complete`, `closeAllowed`); `--ack <passo> --result ok|failed [--code <c>]` registra um
resultado, `--retry <passo>` reabre uma vez um passo que falhou, `--status` só lê. Sem o Agentistics, avisa
`AGENTISTICS_ABSENT` e não lista passos. Uso: skill `agentistics`, `method/agentistics-adapter.md`.
`aipex agentistics terminals [--fix] [--json] [--background]` acha as sessões vivas de projetos AIPEx que voltaram sem terminal depois de um reinício e, com `--fix`, as religa (`agentop session attach`); um gancho `SessionStart` faz isso sozinho, a menos que `agentistics.keepTerminals` seja `false` (spec 048).
`aipex-resolve --role cortex [--repo R]` lê o overlay `.aipex/personas.cortex.yaml` e cai no Cortex geral.

### Variáveis de ambiente

| Variável | Efeito |
|---|---|
| `AIPEX_LANG` | `en`, `es` ou `pt` para mensagens (padrão: de `LANG` ou `LC_ALL`; qualquer outro vira inglês) |
| `AIPEX_SESSION_ID` | id da sessão para `aipex-role` |
| `AGENTOP_MANAGED_ID` | definido pelo Agentistics; id da sessão só quando nenhuma fonte acima dá um |
| `AIPEX_WORKSPACE` | pasta do workspace (deve conter `.aipe/`) |
| `AIPEX_PAIR_ANY` | `1` ou `true` permite commit de um par pela metade mesmo assim |
| `AIPEX_HOME` | substitui `~/.aipex` |

A guarda de pares se aplica apenas a arquivos de um grupo que existem no repositório. Assim,
um workspace com apenas `AGENTS.md` faz commit sem precisar de exceção.

## Com ou sem Agentistics

O AIPEx funciona por conta própria e também dentro do Agentistics (decisão do autor em 2026-11-24).
Alguns recursos pertencem ao Agentistics: são nativos no AIPEx, mas aparecem apenas quando o
Agentistics está presente. Sem ele, o AIPEx os perde sem quebrar (specs 018 e 019). O motor
da passagem, o arquivo de roster da Nay e a dica já estão disponíveis:

| Recurso | Com Agentistics | Sem Agentistics |
|---|---|---|
| Passagem de liderança | sequência automatizada (papel, vínculo da tarefa, aposentadoria, grupo, adoção de workers) pelo adaptador | o documento de handoff e o método; `aipex-role inherit` apenas atualiza registros de papel |
| Nay | assistente paralela ao gestor; pergunta a você antes de cada gestor que ela abre; `role set` e `inherit` mantêm `.aipex/nay/roster.json` | ausente, nenhum arquivo escrito |
| Córtex (consultor de raciocínio pesado, `specs/023-cortex.md`) | sessão numa subtarefa com o rótulo `aipex:cortex`, aprovação do gestor por mensagem, devolução do relatório | subagente nativo ou a execução própria do harness, registro local, mesmo pedido e mesmo relatório |
| Dica do Agentistics | não exibida | uma linha no fim de `aipex status`, `aipex limits` ou `aipex doctor` no terminal, nunca com `--json` ou `--quiet`, no máximo uma vez por semana (`hints.periodDays`); `aipex hints off` |

## Custo em tokens, medido

O AIPEx soma contexto fixo a cada sessão: cerca de 1,1 a 1,3 mil tokens estimados (hook SessionStart 38 a 237, bloco do instalador 390, descrições de skills e agentes 700; `caracteres / 4`, uma estimativa). O que ele economiza (roteamento para modelo mais barato, menos retrabalho) **ainda não aparece em dados** numa instalação nova: os ledgers do roteador e de valor ficam vazios até você usar. `node scripts/measure-tokens.mjs` reproduz os números offline e separa medido, estimado e não medido; tabela e método em [docs/TOKENS.md](docs/TOKENS.md).

## O que há dentro

| Caminho | Finalidade |
|---|---|
| `.claude-plugin/` | manifesto do plugin e entrada de marketplace |
| `hooks/hooks.json` | hook SessionStart que injeta o contexto do papel atual (no máximo 1.200 caracteres; acima disso imprime uma linha `OVER_BUDGET`, nunca um texto cortado) e um guard `PreToolUse` que recusa despacho ou lançamento de harness sem modelo explícito (`specs/010-router.md` §3.10); um segundo hook SessionStart religa as sessões do Agentistics que ficaram sem terminal (spec 048) |
| `skills/` | operate-laws, leadership, dispatch, proportional-checks, report, config-chat, adjust-chat, agentistics |
| `agents/` | interface-behavior, visual-polish, mirror-and-docs, sweep (a linha `model:` de cada arquivo é onde o modelo é alterado), mais `cortex` (consultor só de leitura para uma pergunta difícil, sem modelo fixo) |
| `scripts/` | papel, resolvedor de especialista e guarda de pares (Node, sem dependências) |
| `bin/` | shims `aipex-role`, `aipex-resolve` no PATH da ferramenta Bash (Node 18+) |
| `method/` | os documentos do método |
| `install.mjs` | instalador para qualquer harness |
| `specs/` | especificações; `aipex status` (spec 024) responde "onde estou" em um comando só de leitura; `aipex runtime gc` (spec 025) simula a coleta de versões antigas do runtime; `aipex spend` e `aipex spend report` (spec 011) resumem gastos do registro, custo de referência, ociosidade e tetos; `aipex sync-upstream` (spec 026) gera propostas YAML de política upstream e `sync.diff`; `aipex value` (spec 028) registra e compara métricas locais de tarefas antes/depois |
