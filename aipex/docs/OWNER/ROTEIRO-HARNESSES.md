# Roteiro do dono: testar Cursor, Copilot e Kimi de verdade

> **Status: alfa.** Decisão do dono (2026-12-02): neste PC ele não consegue testar os três; ficam marcados como "alfa" no pacote e nos docs até alguém rodar este roteiro.

Para quem tem as ferramentas e as contas (o agente nunca entra nelas: spec [031](../../specs/031-tier2-live-verification.md) §4). Base: specs [020](../../specs/020-harness-contract.md) §3.1, [031](../../specs/031-tier2-live-verification.md) e [032](../../specs/032-marketplace-packaging.md). Os comandos abaixo existem no código de hoje; o que é a ferramenta de terceiros (abrir, perguntar) vem das specs e **precisa ser conferido por você**, com a versão que você tem.
Use **só contas pessoais** (nada de conta de trabalho). Nada daqui publica ou envia coisa alguma.

## 0. Antes de tudo

- Node 18+ e git. Clone do fork e, na pasta do clone, um projeto de teste **descartável**:

```bash
mkdir -p ~/teste-harness && cd ~/teste-harness && git init
aipex --workspace ~/teste-harness --harness cursor --dry-run   # ensaio: não escreve nada
```

- Se o `aipex` não estiver no PATH, troque por `node <clone>/aipex/install.mjs` ([GUIA-INICIO](../GUIA-INICIO.md) passo 4).
- Instalar o AIPEx só escreve o bloco `aipex:begin/end` no `AGENTS.md`, `~/.aipex/runtime/<versão>/` e o bloco do `pre-commit`. Nenhum dos três (Cursor, Copilot, Kimi) tem hoje instalador próprio: o adaptador deles é `install.kind: markdown`, arquivo `AGENTS.md`, `usage: none`, sem argumento de modelo.
- Anote antes: nome e versão de cada ferramenta (`cursor-agent --version`, `copilot --version`, `kimi --version`, ou "Ajuda → Sobre" no app) e o plano da conta.

## 1. O que o agente já fez e você só confirma (031 P1, P2)

`aipex status` e `aipex doctor` depois de instalar com o harness. Os nomes que o adaptador espera (spec 020 §3.1 e `harness-adapters.mjs`):

| Harness | Programa | Pasta do usuário | Instruções lidas |
|---|---|---|---|
| Cursor | `cursor-agent` | `~/.cursor` | `AGENTS.md`, `.cursor/rules/*.mdc` |
| Copilot | `copilot` | `~/.copilot` | `AGENTS.md`, `.github/copilot-instructions.md` |
| Kimi | `kimi` | `~/.kimi` | `AGENTS.md` |

Confira e **registre** se o nome do programa e a pasta batem com o que você tem (campo `detect` da 031 P1). Se não baterem, anote o nome real: é defeito do adaptador.

## 2. Instalar e ver a ferramenta ler o bloco

```bash
cd ~/teste-harness
aipex --workspace ~/teste-harness --harness cursor      # troque por copilot ou kimi
cat AGENTS.md | head -20                                 # o bloco aipex:begin ... aipex:end
aipex --workspace ~/teste-harness --harness auto --dry-run   # deve listar a ferramenta que você tem
```

Abra a ferramenta **nesta pasta** (`cd ~/teste-harness && cursor-agent`, `copilot` ou `kimi`; ou o app apontado para a pasta) e pergunte: `Que regras do AGENTS.md você está seguindo?` (leitura, não gasta tarefa).

Conferir (marque sim/não, com a versão):
- ela cita o bloco do AIPEx (papéis, escolha de modelo)? (020 §3.1 "Instruções")
- no Cursor, ela também lê `.cursor/rules/*.mdc`, `.cursor/skills/`, `.claude/skills/`? (só para registro; o AIPEx não escreve neles hoje)
- o que aparece no `git status` da pasta, além do `AGENTS.md`?

## 3. Pacote (spec 032, só Cursor e Copilot)

```bash
aipex package cursor --out ~/pacotes     # ou: aipex package copilot --out ~/pacotes
aipex package cursor --check             # valida sem deixar arquivos
```

Gera `~/pacotes/cursor/` (`.cursor-plugin/plugin.json`, `rules/aipex.mdc`, `agents/*.md`, `skills/`…) e `~/pacotes/copilot/` (`plugin.json`, `copilot-instructions.md`, `agents/*.agent.md`…). Os dois estão marcados `<aipex-dir>` onde o caminho real de instalação é **verify**. Não existe `--smoke` para eles hoje: só o Gemini tem teste de instalação; o resto é manual.

Registre o que a 032 §3.3/§3.4 deixou como **verify**, com a versão e a data:
1. **Cursor:** o nome e o lugar do manifesto de plugin (`.cursor-plugin/plugin.json`?), se existe arquivo de marketplace à parte, e onde o plugin fica depois de instalado (vira o `<aipex-dir>`).
2. **Cursor:** o contrato do hook (`sessionStart`) aceita o mesmo JSON? (só decide se um hook entra depois; não é obrigatório agora)
3. **Copilot:** o nome e o lugar do manifesto, se CLI e VS Code usam o mesmo formato, se aceita o manifesto do Claude pronto, e quais nomes de `tools` o `.agent.md` aceita (hoje o campo é omitido).
4. **Os dois:** a ferramenta carrega o pacote de uma pasta local, sem login nem rede? (é o critério de "smoke" da 032 §3.7 item 8). Se exigir login ou rede: registre "pulado, motivo".
5. Quantos caracteres de contexto o pacote injeta numa pasta nova (limite 1.200, 032 P10) e se carrega duas vezes quando o plugin do Claude também está instalado (K6).

## 4. Medidor de uso (spec 031 §3.2 e P3 a P6; vale para os três)

Só **uma pessoa** com a conta real responde, e só com um comando de leitura (nada de laço nem benchmark, 031 §8 q5). Para cada ferramenta, ligado e depois com a rede desligada (modo avião ou `unshare -n`):

1. Existe medidor local (porcentagem, restante ou tokens por sessão), ou só um painel na web? Web = `none`, encerra.
2. Funciona offline e sem o AIPEx passar credencial? (`networkByCli` sim/não)
3. Se for um comando: saída estruturada ou texto? igual em duas execuções? traz identidade da conta, horário de reinício, horário de atualização?
4. Se forem arquivos de sessão: ficam na pasta da própria ferramenta, só crescem, a última linha sai ao vivo, registram tokens por turno? a ferramenta declara um teto?
5. Mostra a franquia do plano ou só o gasto por requisição? (só gasto não é janela de uso)
6. O que diz com duas contas ou nenhuma logada?
7. Kimi em especial: o CLI imprime a cota ou só guarda logs? Copilot: o uso é local ou só na página da conta do GitHub? Cursor: local ou só no painel?

Copie a saída crua para um arquivo seu, **trocando** e-mails, tokens e caminhos por `ana@example.com`, `<token>`, `/home/ana`. Não cole saída bruta em lugar nenhum público.

## 5. O que registrar (e onde)

Por harness, uma linha da tabela da [spec 027 §7](../../specs/027-usage-readers.md#7-open-questions) (hoje tudo `unverified`) e a matriz da [031 §3.3](../../specs/031-tier2-live-verification.md). Preencha para cada um: **Kind** (`reported`, `counted` ou `no usable meter`), **comando ou padrão de arquivo**, **`verifiedAt`** (data), **`cliVersionSeen`**, **`networkByCli`**, **fixtures** (nome da pasta ou "nenhuma"). Cada célula verificada leva data e versão (031 V6).

Resultado esperado por harness: um de `reported`, `counted` ou `no usable meter`, com data e versão. "Sem medidor útil" é resposta completa e encerra o caminho (031 §3.1). Sugestão de onde anotar: um arquivo `docs/OWNER/RESULTADO-HARNESSES-<data>.md` seu, e depois peça ao líder para passar para as specs.

## 6. Critérios

| Resultado | Sucesso | Falha (o que fazer) |
|---|---|---|
| Instalação (§2) | bloco no `AGENTS.md`, ferramenta o cita, `doctor` sem `error` | a ferramenta ignora o `AGENTS.md`: anote versão e o arquivo que ela lê; não force |
| Pacote (§3) | `package <canal>` exit 0, ferramenta carrega a pasta local sem login | recusa o manifesto: anote a mensagem exata e o nome do campo (vira `verify` resolvido na 032) |
| Medidor (§4) | resposta clara às 7 perguntas, com data e versão | qualquer "não sei": deixe `unverified`, não chute |

Em qualquer falha: parar, anotar a mensagem exata, não repetir em laço.

## 7. Como reverter

```bash
cd ~/teste-harness
aipex --uninstall --workspace ~/teste-harness --harness cursor,copilot,kimi
git status                         # deve ficar limpo (um AGENTS.md só com o bloco é apagado)
aipex --uninstall --purge --workspace ~/teste-harness --harness cursor,copilot,kimi   # opcional: também os arquivos que o instalador escreveu e você não mexeu
rm -rf ~/pacotes                   # os pacotes gerados (§3); nada foi publicado
aipex doctor                       # sem erro
```

Se você instalou algum pacote dentro de uma ferramenta, remova-o pela própria ferramenta (menu de plugins ou o comando de desinstalar dela); o AIPEx não faz isso. Suas respostas em `~/.aipex/` ficam, a menos que apague a pasta à mão.

## 8. Não faça (precisa do "sim" do dono)

Publicar em marketplace, criar release, abrir conta de publicador ou subir para o GitHub (spec 032 §6 passo 5). Este roteiro só testa em local e descartável.
