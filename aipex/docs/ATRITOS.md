# Atritos de primeiro uso (defeitos de produto, nada implementado)

Achados ao testar o [GUIA-INICIO.md](GUIA-INICIO.md) num clone novo, em 2026-12-02. Cada item é um defeito ou arestas do produto, não da documentação (essas foram corrigidas no guia). Ordem: do que mais atrapalha para o que menos.

| # | Onde | O que acontece | Sugestão |
|---|---|---|---|
| A2 | instalador → `status`/`route` | Após `aipex --workspace X`, `aipex status` mostra `Layout: migration pending` e `route` falha com `LAYOUT_OLD` até rodar `aipex migrate` à mão. O instalador só migra a pasta do usuário. | O instalador migrar o workspace também, ou dizer a próxima linha ao terminar. |
| A3 | instalador | Sem `--workspace`, usa a pasta atual sem avisar (de `/` tentou gravar `/AGENTS.md`). | Mostrar a pasta escolhida e pedir confirmação, ou exigir `--workspace` fora de um repositório git. |
| A4 | `aipex init` | Uma resposta vazia/inválida aborta tudo com `NO_ANSWER`, sem dizer qual pergunta falhou; a pergunta do `gemini` aparece duas vezes antes de abortar. | Dizer a pergunta e permitir repetir. |
| A1 | CLI inteira | `aipex --help` e `aipex -h` dão `unknown option` (exit 2); não há lista de comandos. | Um `--help` com os comandos de `install.mjs` (hoje só o README os lista). |
| A5 | `aipex init` | `--workspace` não é aceito pelo `init` (o instalador aceita), e o erro só imprime o uso. | Aceitar `--workspace` ou citar "rode dentro da pasta". |
| A6 | `limits`/`doctor` | `aipex limits` sem nenhuma conta imprime nada e sai 0. `aipex doctor` sai 4 por avisos normais de recém-instalado. | Uma linha "nenhuma conta; rode aipex init"; separar aviso esperado de problema. |
| A7 | `status` | Continua `Router: not set up` mesmo depois de `init` e de `route` decidir normalmente. | Alinhar o critério do `status` com o do `route`. |
| A8 | `init --answers --dry-run` | Sem terminal não emite token (`NO_TERMINAL`); não dá para ensaiar um arquivo de respostas em script/CI. | Intencional por segurança; documentar no `--help` quando existir (A1). |
| A9 | instalador `--harness claude` | Sem o comando `claude` imprime os dois comandos do plugin mas termina com `Done.` e exit 0, o que parece sucesso total. | Terminar com "falta instalar o plugin" e talvez exit diferente de 0. |
| A10 | README | A seção Install do README não fala de `npm install -g` nem de `aipex` no PATH, mas cita `aipex ...` por todo o texto. | Linkar o guia (feito) e dizer como obter o comando `aipex`. |
