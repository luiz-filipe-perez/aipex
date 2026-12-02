# Atritos de primeiro uso (defeitos de produto, nada implementado)

Achados ao testar o [GUIA-INICIO.md](GUIA-INICIO.md) num clone novo, em 2026-12-02 (reteste em [OWNER/INSTALACAO-LIMPA.md](OWNER/INSTALACAO-LIMPA.md): A1 e A2 já corrigidos no código, A13 novo). Cada item é um defeito ou arestas do produto, não da documentação (essas foram corrigidas no guia). Ordem: do que mais atrapalha para o que menos.

| # | Onde | O que acontece | Sugestão |
|---|---|---|---|
| A2 (resolvido: o instalador migra e o `status` sai `current`) | instalador → `status`/`route` | Após `aipex --workspace X`, `aipex status` mostra `Layout: migration pending` e `route` falha com `LAYOUT_OLD` até rodar `aipex migrate` à mão. O instalador só migra a pasta do usuário. | O instalador migrar o workspace também, ou dizer a próxima linha ao terminar. |
| A3 | instalador | Sem `--workspace`, usa a pasta atual sem avisar (de `/` tentou gravar `/AGENTS.md`). | Mostrar a pasta escolhida e pedir confirmação, ou exigir `--workspace` fora de um repositório git. |
| A4 | `aipex init` | Uma resposta vazia/inválida aborta tudo com `NO_ANSWER`, sem dizer qual pergunta falhou; a pergunta do `gemini` aparece duas vezes antes de abortar. | Dizer a pergunta e permitir repetir. |
| A1 (resolvido: `aipex --help` lista os comandos) | CLI inteira | antes dava `unknown option`. | Um `--help` com os comandos de `install.mjs` (hoje só o README os lista). |
| A5 | `aipex init` | `--workspace` não é aceito pelo `init` (o instalador aceita), e o erro só imprime o uso. | Aceitar `--workspace` ou citar "rode dentro da pasta". |
| A6 | `limits`/`doctor` | `aipex limits` sem nenhuma conta imprime nada e sai 0. `aipex doctor` sai 4 por avisos normais de recém-instalado. | Uma linha "nenhuma conta; rode aipex init"; separar aviso esperado de problema. |
| A7 | `status` | Continua `Router: not set up` mesmo depois de `init` e de `route` decidir normalmente. | Alinhar o critério do `status` com o do `route`. |
| A8 | `init --answers --dry-run` | Sem terminal não emite token (`NO_TERMINAL`); não dá para ensaiar um arquivo de respostas em script/CI. | Intencional por segurança; documentar no `--help` quando existir (A1). |
| A9 | instalador `--harness claude` | Sem o comando `claude` imprime os dois comandos do plugin mas termina com `Done.` e exit 0, o que parece sucesso total. | Terminar com "falta instalar o plugin" e talvez exit diferente de 0. |
| A10 | README | A seção Install do README não fala de `npm install -g` nem de `aipex` no PATH, mas cita `aipex ...` por todo o texto. | Linkar o guia (feito) e dizer como obter o comando `aipex`. |
| A11 | `specs/014` §8.1 | A linha de base fala em 10 descrições (2.330 caracteres); hoje são 13 (2.778), com 222 de folga sob o teto de 3.000. Uma 14ª descrição acima de 222 caracteres reprova o teste. Nada estoura, mas a tabela do spec está velha e a folga é curta. | Reabrir o teto ou enxugar descrições; atualizar §8.1 com `scripts/measure-tokens.mjs`. |
| A12 | `measure-tokens` / 014, 028 | Sem ledger do roteador nem do valor nesta máquina, a economia (modelo mais barato, menos retrabalho) não tem nenhum número: só o custo fixo (~1,1 a 1,3 mil tokens estimados por sessão) é medido. | Alimentar os ledgers em uso real (≥10 tarefas por grupo) e rodar `scripts/measure-tokens.mjs --ledger ... --value ...`. |
| A13 | `route`/catálogo | Com só Codex (ou só Gemini, Cursor, Copilot, Kimi) o catálogo vem com `model: null`: `aipex route` sai 13 (`CATALOG_GAP`, `MODEL_NULL`) e `doctor` avisa `CATALOG_GAP` ×3 logo após um `init` correto. Só o Claude tem modelos prontos. | Dizer no fim do `init`/`status` quando o assistente respondido não tem modelo no catálogo e qual comando preenche; ou marcar esse aviso como esperado. |
