# QA da integração 4 (revisão de outro autor, só leitura)

Data: 2026-12-01. Branch `w/integration-4` (`503d14f`) comparada com `main`. Revisor: Claude Opus 5.5, sessão c897e6eb8e (worker).
Escopo: tudo o que entrou entre `main` e `w/integration-4`. Isso inclui o role assert ligado ao motor de passagem 018
(`scripts/lib/handoff-core.mjs`, `scripts/agentistics.mjs`) e o role assert chamado pelo `install.mjs`. Inclui também
o `aipex report` (`scripts/report.mjs`, `scripts/lib/report-core.mjs`, `skills/report/SKILL.md`, a chave `reports.enabled` em
`config-core`, schema e fixtures, e `reports/` em `paths.mjs`, `migrate.mjs` e 015/016) e as specs 033, 034, 035 e 036,
com as remissões em 018, 019 e README. Também conferi o relatório anterior, `QA-033-034.md`, item por item.
Nenhum código foi alterado. Este arquivo é a única mudança.

## Suíte

`cd aipex && agentop run --rm -- npm test` terminou com saída 0: **776 testes, 776 passaram, 0 falharam, 0 pulados**
(antes eram 765). Também rodei duas sondas descartáveis no scratchpad, fora do repositório. A primeira testou cerca de
55 entradas de redação, o fingerprint e casos de borda do `assertRole`. A segunda rodou `report draft/send` num
workspace temporário, por `agentop run --rm`. Os números abaixo vêm dessas sondas.

## Bloqueadores

### B1. `report send` mostra um texto, mas o comando `gh` mandaria outro (034 R3/R4)

`send` remonta o texto a partir do `.json` e o redige de novo (`report.mjs:67`). O comentário diz "the file may have
been edited by hand". Só que o comando sugerido usa `--body-file .aipex/reports/<id>.md`, ou seja, o `.md` do disco,
que **não** é redigido de novo e pode ser diferente do texto exibido.

Reproduzi assim: rodei `draft`, acrescentei `leak ana@corp.com /home/ana/secret` ao `.md` e rodei `send`. O texto
exibido não tem o vazamento, mas o arquivo indicado em `--body-file` tem. O dono lê o texto A, confirma e roda um
comando que publica o texto B. Isso quebra a R3 ("the user always sees the final text") justamente no único caminho
de envio. O mesmo acontece com drafts antigos quando a redação melhorar: o texto exibido sai com as regras novas, e o
corpo enviado continua com as antigas.

O teste "re-redacts a hand-edited draft" (`report-cli.test.mjs`) edita o `.json`, e não o `.md`. Por isso passa
sem provar o que diz.

Correção mínima: em `send`, gravar o texto redigido no `.md` (`writeGuarded`) antes de imprimir. Assim o arquivo
continua sendo um só e o teste de contagem de arquivos segue valendo. Outra saída é sugerir `--body-file -` com o
texto no stdin. Também falta um teste que edite o `.md` e confira o conteúdo do arquivo indicado em `--body-file`.

### B2. A 018 diz o contrário do código e da 033 sobre quem verifica o `role`

- `specs/018-leadership-handoff.md:160` (linha nova) diz: "Spec 033 adds the read-back check of `role` in the
  `agentistics` skill, **outside this engine**". A 033 §3 nova e o código dizem o contrário: o motor
  (`handoff-core.mjs` `ack`) recusa o `role` sem uma leitura confirmada. A N1 do QA anterior pedia para alinhar as
  duas, e a correção virou a contradição do outro lado.
- 018 §3.6 (sinopse `--ack <stepId> --result ok|failed [--code <code>]` e a lista de saídas 2/4/5) não tem
  `--readback` nem a saída 3 `ROLE_MISMATCH`/`ROLE_UNVERIFIED`. Quem implementa ou opera pela 018 não fica sabendo
  que o `--ack role` sem `--readback` falha.
- `specs/019-agentistics-adapter.md:86`: a remissão à 033 foi posta como uma **4ª célula** numa tabela de 3 colunas.
  Pelo GFM, a célula a mais é descartada na renderização, então a regra some de quem lê o markdown renderizado.
- `method/leadership-handoff.md` (a tabela que a skill manda seguir no laço) não cita a leitura de volta.

Isso é bloqueador porque a 018 é a spec dona do motor e hoje ensina a pular a verificação. A correção é de texto:
trocar a frase da 018 por "o motor recusa o `role` sem `--readback` verificado (033 §3)", acrescentar `--readback` e
a saída 3 em 018 §3.6, mover a nota da 019 para dentro da 3ª célula (ou para um parágrafo) e pôr uma linha no
método.

## Notas (não bloqueiam)

### Motor de passagem (018 + 033)

- **N1. A saída 3 tem dois sentidos em `aipex agentistics handoff`.** `NO_WORKSPACE` já saía com 3
  (`agentistics.mjs:60`), e agora a falha de papel também sai com 3. A skill diz "exit 3 means stop and report it"
  (`ROLE_*`). Um workspace ausente vira, então, um relatório de papel falso pela 034 R1. Sugestão: dar outro número
  à falha de papel, ou mandar a skill ler `warnings[].id`/`steps.role.code` em vez do número.
- **N2. Uso errado consome uma tentativa.** No `ack`, a verificação de papel roda **antes** da validação
  `--result ok --code <inválido>`. Assim, `--ack role --result ok --code foo` sem leitura grava `failed`/
  `ROLE_UNVERIFIED` e gasta a tentativa, em vez de sair com 2 `USAGE` sem mudar nada. Basta inverter a ordem.
- **N3. Os testes do laço fabricam uma leitura que passa.** Em `drive()` (`handoff.test.mjs:70`), quando o fake não
  aplicou o papel (`skipExec`, teste F1), a leitura usada é `fake.roles[NEW] || 'leader'`. Ou seja, o teste inventa
  uma leitura de líder para um setter que não rodou, e esse é exatamente o caso que a 033 quer pegar. O E2E de
  `handoff-durable.test.mjs:238` manda sempre a mesma leitura fixa, sem olhar o estado. Os dois testes novos de 033
  cobrem sem leitura, prefixo errado, retry e `already`. Faltam quatro casos: `--readback` com JSON inválido
  (o caminho do `catch`), `--result failed --code already` (o ramo tolerado), handoff de `manager` (`leader` nativo)
  e F1, em que o `role` reaberto exige nova leitura.
- **N4. `retried` sobrevive à F1.** Quando `link` responde `leader_only` e o `role` volta a `pending`, a flag
  `retried` do `role` fica. Se o `role` já tinha usado o retry, a primeira falha de leitura depois da F1 vira
  `HANDOFF_STUCK`. Isso já existia antes, mas agora a falha de leitura é mais provável. Vale uma linha na 018 dizendo
  se é intencional.
- Conferido e correto: o `role` não resolve sem leitura em `ok` nem em `already`, e `unavailable` continua `pending`
  sem pedir leitura. O `link` não anda enquanto o `role` não estiver resolvido. `--retry` uma vez e, na segunda, 5
  `HANDOFF_STUCK`. `--readback` em outro passo é ignorado, e `--readback` sem `--ack` é `USAGE`. O estado é gravado
  antes do `return 3`.

### Role assert (033) e itens abertos do QA anterior

- **N5. O B1 anterior está resolvido.** `install.mjs:401` encaminha `aipex role assert`, e
  `role-assert.test.mjs` chama pelo mesmo caminho que a skill documenta (exit 0/3/3/2 e o formato `--json`). A N7
  anterior (lacunas do CLI) também está resolvida.
- **N6. Continuam abertos:** a N4 anterior (a 033 não cita a leitura `auto`; `want worker` + `auto` dá MISMATCH), a
  N5 anterior (`{ok:false, error, role:'leader', title:'[ LEADER ] - a'}` dá `ok:true`, conferido na sonda) e a N6
  anterior (`NATIVE['constructor']` sem `Object.hasOwn`). `LÍDER` em NFD continua falhando, o que é coerente com o
  rigor declarado.
- **N7. A N2 anterior foi resolvida na spec, mas não nas skills.** A 033 §3 e a 034 R1 dizem que só a saída 3 ativa
  dispara relatório. Só que `skills/report/SKILL.md` lista `ROLE_MISMATCH` sem essa ressalva, e
  `skills/agentistics/SKILL.md:29` diz para o aviso passivo de início de sessão: "report it, change nothing". O
  modelo segue as skills, então o aviso passivo vai gerar draft. Basta pôr a mesma ressalva nas duas skills.

### Report (034)

- **N8. O B2 anterior foi atendido no mínimo pedido, e sobram vazamentos não declarados.** A R3 agora lista o que é
  coberto e os limites, e `code` e `env` passam a ser redigidos, com teste. Os 11 casos da tabela anterior que a
  spec promete cobrir agora saem redigidos. Os que ela declara como limite (repo e organização, nome de pessoa,
  credencial em URL, caminho sem aspas com espaço) continuam passando, como declarado. Fora da lista de limites, a
  sonda achou estes vazamentos:

  | Entrada | Saída | Comentário |
  |---|---|---|
  | `/mnt/c/Users/ana/x` | inalterada | o caminho de home mais comum no WSL, onde este projeto roda |
  | `file:///home/ana/x` | inalterada | o lookbehind `(?<![\w/.])` bloqueia depois de `/` |
  | `"password": "hunter2"`, `password: hunter2`, `--password hunter2` | inalterada | só `NOME=valor` é coberto; JSON e YAML são a saída mais comum |
  | `aws_secret_access_key = wJalr…` | inalterada | espaço em volta do `=` |
  | `Cookie: session=…`, `Basic dXNl…` | inalterada | cabeçalhos de autenticação além de Bearer |

  Também há falso positivo por substring: `keyboard=us`, `monkey=1`, `turkey=…` e `tokens=5` viram `<secret>`. Isso
  é inofensivo para a privacidade, mas apaga dados úteis do diagnóstico. A redação é idempotente nas 55 entradas.
  Recomendo cobrir `/mnt/<letra>/Users/`, `file://` e `"chave": "valor"` antes do primeiro envio real, ou listar
  esses casos como limites na R3.
- **N9. Efeito colateral do fingerprint por basename (a N8 anterior).** O objetivo foi atingido: `node /a/x.mjs` e
  `node /a/y.mjs` geram ids diferentes. Só que o regex tira o diretório de **todo** token do comando. Com isso,
  `cat /home/ana/a.txt` e `cat /etc/a.txt`, ou `curl https://a.com/v1/x` e `curl https://b.org/x`, geram o mesmo id,
  e a R5 junta problemas diferentes. É aceitável, mas vale uma frase na 034 §4.
- **N10. Continuam abertos:** a colisão de separador (`'a|b','c'` igual a `'a','b|c'`, conferido) e as credenciais
  de URL (agora declaradas na R3).
- **N11. Bordas do CLI:** `draft --summary --json` grava `summary: "--json"` e ainda imprime JSON. O `--body-file`
  é relativo ao workspace, então o `gh` só funciona se rodar da raiz dele (vale dizer isso na saída). `draft` ignora
  `reports.enabled` quando a config é inválida (`cfg.ok === false`): fica ligado, o que é aceitável, mas não está
  escrito. Não conferi se `reports.enabled: true` no workspace religa o que o usuário desligou (todas as camadas, sem
  regra de afrouxamento). O efeito é só local, então o risco é baixo.
- **N12. Texto velho na 034 e no README:** a §4 ainda diz "No sending, no CLI yet" (sobre a primeira fatia, mas lida
  junto da §5 confunde), e a linha da 034 no `specs/README.md` diz "(redaction and draft core)", embora o CLI já
  exista.
- Conferido e correto: `reports/` está em `paths.mjs`, em `IGNORED` (`migrate.mjs`, que gera o `.gitignore` do
  instalador) e em 015 §3.1/§3.4, e o golden foi atualizado de acordo. O schema `effective` exige `reports` e as
  quatro fixtures o têm. `send` não roda nada e não acessa a rede. O título do `gh` tira `"$\`\\`. `show`/`send`
  validam o id (`^[0-9a-f]{12}$`), o que evita caminho arbitrário. Exit 4 com `reports.enabled: false` não grava
  nada (testado).

### 035 e 036 (só spec)

- **N13. A 035 T1 falha na árvore real hoje.** A C6 exige `/NOTICE`, que não existe na raiz (a 029 §3 o planeja como
  "new file, not in upstream"). C1–C5 batem com a árvore: nenhuma pasta de skill em comum, plugin `aipe`, `bin/aipe`,
  e hooks registrados em `SessionStart`/`SessionEnd`. A 035 deve dizer que criar o `NOTICE` vem antes, ou a T1 nasce
  vermelha.
- **N14. A C7 da 035 e a E2 da 036 discordam no pathspec.** A C7 exclui só `.github/README.md`. Com isso,
  `.github/workflows/aipex-ci.yml`, um arquivo novo do fork e não uma edição listada no `UPSTREAM.md`, faz a C7 falhar
  sempre. A E2 da 036 exclui `.github` inteiro e trata os `aipex-*` à parte. Sugestão: a C7 aceitar `aipex-*` e
  `.github/README.md`, como a 029 §3 já lista.
- **N15. A flag `--tag` só aparece de um lado.** A 035 R6 roda `--tag <new-tag>` e a 036 depende disso, mas o CLI
  da R1 só tem `--tree` e `--json`. Além disso, a C7 compara com `<last-synced-tag>`, enquanto a R6 passa o tag
  novo. Falta dizer qual dos dois é a base no PR de sync (o novo, depois do merge).
- **N16. Ambiguidade na 036 T3.** A T3 chama de "reused by 035 C7" um teste de presença dos três guards, mas a C7 é
  um diff contra a lista do `UPSTREAM.md`, não uma checagem de guard. Vale separar os dois ou ajustar a frase.
- O resto da 035 e da 036 está coerente com a 029 (merge só de tags, sem rebase, sim do dono para push, PR e merge,
  nenhum comando executado pela spec).

## Veredito

**Reprovado como está; aprovado depois de B1 e B2.** O role assert funciona de ponta a ponta. Pelo `aipex role assert`
e dentro do motor, o `role` não resolve sem uma leitura verificada, e não achei regressão no handoff (suíte verde,
F1, F2 e degradação intactos). O B1 é pequeno, mas é o único caminho de envio, e hoje o que o dono lê não é o que
o `gh` mandaria. O B2 é só texto, mas a 018 é a spec dona do motor e hoje descreve a verificação como fora dele. N1,
N7 e os vazamentos da N8 valem corrigir junto, porque cada um é uma linha.

## Resolvido

Suíte depois das correções: 779 testes, 0 falhas.

- **B1** `report send` grava o texto redigido no `.md` antes de imprimir; o `--body-file` aponta para o que foi exibido. Teste novo edita o `.md` à mão e compara o arquivo com o texto mostrado.
- **B2** 018 (linha do §3.5, sinopse e regras de `--readback`/saída 3/`USAGE` no §3.6), célula da 019:86 movida para a 3ª coluna, linha no `method/leadership-handoff.md`.
- **N1** a 018 diz para ler `warnings[].id`, não o número 3; (não mudei o número do código).
- **N2** `--result ok --code <inválido>` agora dá `USAGE` antes do role check e não consome tentativa (teste novo).
- **N7** skills `report` e `agentistics`: só o exit 3 de `aipex role assert` dispara relatório, não o `ROLE_MISMATCH` passivo.
- **N8** redação de `/mnt/<letra>/Users`, `file:///home` e JSON `"password": "..."` (teste novo; R3 da 034 atualizada). Continuam fora: `password: x` em YAML, `--password x`, `Cookie`/`Basic`, espaço em volta do `=`.
- **N13–N16 (só spec)** 035 T1 cita o pré-requisito `/NOTICE`; C7 aceita `.github/workflows/aipex-*`; `--tag` entra no CLI da 035 com a base explicada; 036 T3 deixa de se dizer "reused by C7".
- **Não tratado** N3 (testes extras), N4, N5, N6, N9–N12, ponteiro do README da 034.
