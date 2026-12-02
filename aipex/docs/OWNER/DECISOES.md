# Decisões que dependem do dono

Preparado em 2026-12-02. Cada item: pergunta, opções, **recomendação do líder**, o que acontece em cada opção e o que bloqueia. Em 2026-12-02 o PE disse por voz "pode dar sim para tudo e continuar": vale como **sim a todas as recomendações** abaixo (ver "Resposta do PE de 02/12"). Respostas anteriores seguem em "Respostas já dadas". Contexto: [RELEASE-V0.2.0](RELEASE-V0.2.0.md).

| # | Decisão | Bloqueia |
|---:|---|---|
| 1 | **Decidido (a):** nome `aipex`; contas de marketplace adiadas. Publica só na v1 | publicar em marketplace |
| 2 | **Decidido:** Q2 desligado, Q5 só relatório, Q8 sim (linha em `status`) | nada |
| 3 | **Decidido (b):** `undo` reverte ajustes; entra depois da tag v0.2.0 (**feito em 03/12, depois da tag**) | nada |
| 4 | **Decidido (c):** `init --dry-run` + `--answers-template` aprovados (código nesta linha) | nada |
| 5 | **Decidido (a):** subir para 0.2.0 e tag `aipex-v0.2.0` quando os gates fecharem | G5f e a tag |
| 6 | **Decidido (a):** arquivar o antigo, só depois do 1º release e do aviso ao Bryan (feito pelo PE) | anúncio e URLs de instalação |
| 7 | **Decidido (a):** Issues do fork ligadas (já estão) | nada |
| 8 | Já são seus, sem spec nova. **G3 (Windows): decidida pelo gerente por delegação do PE em 03/12**: basta o aviso "testado só no Linux" nas notas e no README | v0.2.0, publicar o fork |

## Resposta do PE de 02/12 (voz: "pode dar sim para tudo e continuar")

Vale como SIM a todas as recomendações deste arquivo:

| Item | Decisão |
|---:|---|
| 1 | (a) nome `aipex`; contas de marketplace adiadas |
| 2 | Q2, Q5 e Q8: sim às recomendações (Q2 desligado, Q5 só relatório, Q8 linha no `status`) |
| 3 | (b) `undo` reverte ajustes; entra depois da tag v0.2.0 |
| 4 | (c) `init --dry-run` somente leitura + `--answers-template` aprovados; o `init` real sem terminal continua recusando |
| 5 | (a) 0.2.0 nos dois arquivos e tag `aipex-v0.2.0` quando os gates fecharem |
| 6 | (a) arquivar o repositório antigo, só depois do 1º release e do aviso ao Bryan (o PE manda) |
| 7 | (a) Issues do fork ligadas (já estão ligadas hoje) |

## Respostas já dadas (2026-12-02)

| Assunto | Resposta do dono | O que o agente faz |
|---|---|---|
| `aipex undo` e ajustes (item 3) | Manter a sugestão do agente: (b), fazer o `undo` reverter ajustes, depois do v0.2.0 | Entra na fila pós-v0.2.0; a spec 013 A7 fecha quando estiver feito |
| Nome público do pacote (item 1) | Pediu sugestões; só publica na v1 | Sugestões abaixo; o nome interno segue `aipex` até lá |
| Bryan | Você manda o link quando houver versão estável para ele testar | Nada a fazer agora |
| Tag `v0.2.0` | O agente prepara; só tagueia com todos os gates verdes (G3 Windows e G5f seguem abertos) | Sem tag antes dos gates |
| Cursor, Copilot e Kimi | Você não consegue testar neste PC | Marcados como "alfa" no pacote e nos docs |
| Itens 2 (030) e 4 (`init --dry-run`) | Você não sabia o que eram; explicados abaixo | Resolvido pelo sim geral de 02/12 (ver acima) |

## 1. Nome público do pacote ([032](../../specs/032-marketplace-packaging.md) Q5 e Q7)

- **Pergunta:** o nome nos pacotes (Gemini, Cursor, Copilot, Claude) segue o novo nome do repositório ou fica `aipex`? E qual conta é dona de cada listagem?
- **Opções:** (a) nome do pacote `aipex`, só a URL do repositório muda; (b) nome novo igual ao do repositório; (c) adiar tudo.
- **Recomendação: (a) para o nome; e (c) para as contas**: não escolher conta de marketplace agora, porque ainda não existe publicação (032 passo 5 nem foi construído).
- **Consequência:** (a) mantém instalações e docs como estão; o gerador já lê o nome do `plugin.json` e nada muda no código. (b) obriga a mudar manifestos, README e testes. (c) não custa nada.
- **Bloqueia:** só a publicação em marketplace. O v0.2.0 oculto não depende disso.

- **Sugestões de nome público (resposta de 2026-12-02: só publica na v1).** Todos conferidos com `npm view` em 2026-12-02: nenhum existe no npm (nem `aipex`). Isso não garante marca livre nem nome livre nos marketplaces do Cursor, Copilot ou Gemini; confira lá antes de publicar.

| Nome | Prós | Contras |
|---|---|---|
| `aipex` (manter) | Já é o nome nos docs, comandos e testes; nada muda | Parece o AIPe (do Bryan): pode confundir quem procura |
| `aipex-kit` | Mantém o nome e diz o que é (kit para qualquer harness) | "kit" é genérico; um pouco mais longo |
| `aipex-method` | Destaca que é um método (papéis, aprovação, roteamento) | Soa só como documentação, e o produto tem CLI |
| `aipex-router` | Diz o que o comando principal faz (`route`) | Estreito: o AIPEx faz mais que rotear |
| `aipex-pe` | Marca que é a variante do PE, separa do AIPe | Críptico para quem não conhece o PE |

  **Recomendação: manter `aipex` até a v1 e, se for preciso separar do AIPe, `aipex-kit`.**

## 2. Spec 030 (aprendizado): três perguntas simples

Contexto: o AIPEx pode **aprender com o que já aconteceu**: se um tipo de tarefa falha com um modelo barato, ele passa a sugerir um modelo melhor para esse tipo. A spec 030 tem três perguntas de acabamento sobre isso. **Se você não responder, nada muda: vale o que já está no código.**

- **Q2, o aprendizado já vem ligado?** Hoje vem **desligado**: o AIPEx só aprende depois que você ligar. Faz sentido porque aprender muda o gasto, e os números só ficam confiáveis depois de umas quatro semanas de uso. *Recomendação: manter desligado.*
- **Q5, o AIPEx pode gravar sozinho as faixas do "conselheiro de raciocínio pesado" (Cortex)?** Hoje ele só **mostra um relatório** do que mudaria, sem gravar nada. *Recomendação: manter assim; mudar as faixas é decisão sua.*
- **Q8, o comando `aipex status` mostra uma linha a mais com quantas regras aprendidas estão esperando e quantas já valem?** Hoje essa linha só aparece em `aipex learn status`. *Recomendação: sim, é uma linha pequena (precisa de um ajuste de código e de teste).*
- **Se disser "não" a Q2 ou Q5:** vira mudança de código e de testes. **Q8 "não":** a linha fica só no `learn status`.
- **Bloqueia:** nada.

## 3. `aipex undo` deve reverter ajustes? ([013](../../specs/013-project-adjustments.md) A7)

- **Hoje:** `undo` recusa chaves de ajuste (erro `UNDO_UNSUPPORTED`, saída 7) e cada ajuste imprime o comando inverso.
- **Opções:** (a) manter assim; (b) fazer o `undo` reverter ajustes.
- **Recomendação: (b), depois do v0.2.0.** O diário já guarda arquivo, valor antigo e novo, e a spec 013 pede o desfazer pela 012. É trabalho pequeno.
- **Consequência:** (a) é seguro e honesto, mas a spec 013 fica "parcial" para sempre. (b) fecha o critério A7 e dá um jeito único de desfazer.
- **Bloqueia:** nada do v0.2.0 (as notas já dizem que é parcial); só o "implementado" da 013.

## 4. `init --dry-run` sem terminal ([038](../../specs/038-onboarding-next-step.md) R2, [040](../../specs/040-approval-messages.md))

- **O ponto, em palavras simples:** o comando `init` configura o AIPEx e **pede o seu "sim" num terminal** antes de gravar qualquer coisa. Se você roda sem terminal (um script, um teste, um agente), ele simplesmente recusa, e você não consegue nem **ver o que ele faria**.
- **A proposta:** um modo `--dry-run` que **só mostra na tela o que mudaria, sem gravar nada** e sem precisar do seu "sim", porque não muda nada no disco. Opcionalmente, `--answers-template`, que imprime um modelo em branco das respostas para você preencher.
- **Como fica seguro:** um teste automático prova que o modo não escreve nenhum arquivo.
- **Recomendação: sim aos dois (aprovada).**
- **Decidido pelo PE em 02/12 (sim): (c)**, implementado nesta linha. O `init` real sem terminal continua recusando.
- **Bloqueia:** nada.

## 5. Versão v0.2.0 × pacote 0.1.0 (gate G5f)

- **Hoje:** o README fala em v0.2.0; `package.json` e `plugin.json` dizem 0.1.0. O release-check dá `WARN`. **Detalhe:** a tag `v0.2.0` **já existe no fork e é do AIPe**.
- **Opções:** (a) subir os dois arquivos para 0.2.0 e criar a tag `aipex-v0.2.0`; (b) ficar em 0.1.0 e trocar o README; (c) (a), mas com tag `v0.2.0` (colide com a do AIPe).
- **Recomendação: (a).** O README, a spec e o histórico já tratam como v0.2.0. A tag com prefixo evita colisão com as tags do AIPe e do vigia (ele só olha `v*` do AIPe).
- **Consequência:** (a) zera o aviso G5f. (b) desfaz meses de texto. (c) mistura a sua versão com a numeração do AIPe e pode confundir o vigia e a sincronização.
- **Bloqueia:** G5f e a tag. Comandos exatos em [RELEASE-V0.2.0](RELEASE-V0.2.0.md) seção 3.

## 6. Repositório antigo ([029](../../specs/029-fork-of-aipe.md) §8 passo 10)

- **Contexto:** o repositório antigo não é fork e não vira fork. Em 2026-11-26 você escolheu: fork com nome novo, virar o principal depois, arquivar o antigo. Os campos `repository` do `package.json` e dos manifestos ainda apontam para o antigo.
- **Opções:** (a) arquivar o antigo (somente leitura) e apontar tudo para o fork; (b) renomear o antigo para `aipex-legacy` e o fork virar `aipex`; (c) manter os dois.
- **Recomendação: (a), depois do primeiro release no fork e da mensagem ao Bryan.** Arquivar não apaga nada (o histórico e a tag `pre-fork-2026-11-26` seguem), e mantém o nome já escolhido por você.
- **Consequência:** (a) muda as URLs de instalação (quem usa o antigo precisa trocar). (b) deixa o nome curto, mas renomear quebra links antigos e muda a instalação duas vezes. (c) confunde: dois "AIPEx".
- **Bloqueia:** o anúncio público e a troca dos campos `repository`. Precisa do seu sim (altera URL de instalação).

## 7. Issues do fork

- **Contexto:** o fork do GitHub nasce com Issues desligadas; **elas já estão ligadas** (02/12). O vigia diário abre uma issue quando o AIPe lança versão nova (`issues: write`). O plano B (aviso no resumo do job) segue no workflow só para o caso de as Issues serem desligadas de novo.
- **Opções:** (a) ligar Issues no fork e usar só para o vigia e o seu acompanhamento; (b) manter desligadas e ver as versões do AIPe de outro jeito; (c) ligar e aceitar issues de terceiros.
- **Recomendação: (a) agora; (c) só depois de o fork ficar público e de você querer receber relatos.** Contribuições para o AIPe continuam indo ao repositório do Bryan (issue primeiro).
- **Consequência:** (a) faz o vigia abrir a issue de verdade. (b) perde o aviso. (c) abre uma fila que você precisa atender; os modelos de issue já existem em `.github/ISSUE_TEMPLATE/`.
- **Bloqueia:** nada (o vigia tem plano B); ligar Issues só deixa o aviso mais visível.

## 8. Já são seus, sem spec nova

- **G3 Windows:** basta o aviso "não testado no Windows" (o README já traz) ou você exige uma execução real? Recomendo o aviso para o v0.2.0 e a execução em uma versão posterior (o README já diz isso).
- **Lista privada de nomes de empresa:** rodar a varredura antes de publicar. Recomendo rodar antes de tornar o fork público.
- **Tornar o fork público:** só depois da mensagem ao Bryan ([MENSAGEM-BRYAN](MENSAGEM-BRYAN.md)). Sua regra de 2026-11-26: nada é criado ou publicado antes do seu sim.
- **Conferir o plugin (G4):** rodar `claude plugin validate .` onde o `claude` existe.

## Decisão de 03/12 (G3, Windows)

Decidida pelo gerente por delegação do PE em 03/12: a v0.2.0 sai com o aviso "testado só no Linux" (README e notas da versão), sem exigir execução real no Windows. O job `windows` do CI continua só como sinal. O G5 (lista privada de nomes de empresa) e o G6 seguem sendo do PE: a varredura com a lista privada não roda aqui e fica registrada como pendência nas notas.
