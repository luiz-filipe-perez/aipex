# Decisões que dependem do dono

Preparado em 2026-12-02. Cada item: pergunta, opções, **recomendação do líder**, o que acontece em cada opção e o que bloqueia. Nada aqui foi decidido nem executado. Quando você decidir, o líder atualiza as specs e este arquivo. Contexto: [RELEASE-V0.2.0](RELEASE-V0.2.0.md).

| # | Decisão | Bloqueia |
|---:|---|---|
| 1 | Nome público do pacote | publicar em marketplace |
| 2 | Spec 030: Q2, Q5, Q8 | nada (já funciona assim) |
| 3 | `aipex undo` reverte ajustes? | fechar a spec 013 |
| 4 | `init --dry-run` sem terminal | fechar a spec 038 (R2) |
| 5 | Versão v0.2.0 × pacote 0.1.0 | G5f e a tag |
| 6 | Repositório antigo | anúncio e URLs de instalação |
| 7 | Issues do fork | o vigia do AIPe |
| 8 | Já são seus, sem spec nova | v0.2.0 (G3), publicar o fork |

## 1. Nome público do pacote ([032](../../specs/032-marketplace-packaging.md) Q5 e Q7)

- **Pergunta:** o nome nos pacotes (Gemini, Cursor, Copilot, Claude) segue o novo nome do repositório ou fica `aipex`? E qual conta é dona de cada listagem?
- **Opções:** (a) nome do pacote `aipex`, só a URL do repositório muda; (b) nome novo igual ao do repositório; (c) adiar tudo.
- **Recomendação: (a) para o nome; e (c) para as contas**: não escolher conta de marketplace agora, porque ainda não existe publicação (032 passo 5 nem foi construído).
- **Consequência:** (a) mantém instalações e docs como estão; o gerador já lê o nome do `plugin.json` e nada muda no código. (b) obriga a mudar manifestos, README e testes. (c) não custa nada.
- **Bloqueia:** só a publicação em marketplace. O v0.2.0 oculto não depende disso.

## 2. Spec 030 (aprendizado), Q2, Q5 e Q8

- **Q2: aprendizado desligado por padrão** (`enabled: false`, janela 28 dias)? Opções: sim (já está assim no código) ou ligado. **Recomendo sim:** aprender muda gasto; você liga quando quiser, e os números só valem depois de semanas de dados (030 §8).
- **Q5: faixas do Cortex só em relatório**, sem gravar chaves de política? Opções: sim (já assim) ou gravar. **Recomendo sim:** são constantes de preset; mudar é emenda sua à 016/023.
- **Q8: o `aipex status` mostra a linha `Learned floors: <n> waiting / <n> active`?** Hoje existe só em `learn status`. Opções: sim ou não. **Recomendo sim:** é uma linha, pequena; a 024 manda no formato.
- **Consequência de "não":** Q2 e Q5, vira mudança de código e de testes; Q8, a linha fica só em `learn status`.
- **Bloqueia:** nada. Responder Q2 e Q5 só tira a etiqueta "pendente do dono" da spec.

## 3. `aipex undo` deve reverter ajustes? ([013](../../specs/013-project-adjustments.md) A7)

- **Hoje:** `undo` recusa chaves de ajuste (erro `UNDO_UNSUPPORTED`, saída 7) e cada ajuste imprime o comando inverso.
- **Opções:** (a) manter assim; (b) fazer o `undo` reverter ajustes.
- **Recomendação: (b), depois do v0.2.0.** O diário já guarda arquivo, valor antigo e novo, e a spec 013 pede o desfazer pela 012. É trabalho pequeno.
- **Consequência:** (a) é seguro e honesto, mas a spec 013 fica "parcial" para sempre. (b) fecha o critério A7 e dá um jeito único de desfazer.
- **Bloqueia:** nada do v0.2.0 (as notas já dizem que é parcial); só o "implementado" da 013.

## 4. `init --dry-run` sem terminal ([038](../../specs/038-onboarding-next-step.md) R2, [040](../../specs/040-approval-messages.md))

- **Contexto:** `init` é um portão de aprovação. Sem terminal ele recusa; quem testa sem terminal não consegue nem ver o que mudaria.
- **Opções:** (a) manter assim; (b) permitir `--dry-run` que **só imprime** o que mudaria, sem token e sem escrever nada; (c) (b) mais `--answers-template`, que imprime um modelo das respostas.
- **Recomendação: (c).** Uma simulação que não escreve nada não contorna a aprovação; um teste deve provar zero escrita em disco. Resolve F5/A4/A5 do relatório de uso.
- **Consequência:** (a) mantém a fricção. (b)/(c) dão previsão, e a garantia de "sem escrita" vira regra testada. É o seu "sim" que a spec exige para mexer num portão.
- **Bloqueia:** a spec 038 R2 e a ideia de `init` automático em CI. Não bloqueia o v0.2.0.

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

- **Contexto:** fork do GitHub nasce com Issues **desligadas**, e o vigia diário abre uma issue quando o AIPe lança versão nova (`issues: write`). Sem Issues ligadas, ele não falha: avisa no resumo do job (plano B já implementado), mas você tem que olhar o resumo.
- **Opções:** (a) ligar Issues no fork e usar só para o vigia e o seu acompanhamento; (b) manter desligadas e ver as versões do AIPe de outro jeito; (c) ligar e aceitar issues de terceiros.
- **Recomendação: (a) agora; (c) só depois de o fork ficar público e de você querer receber relatos.** Contribuições para o AIPe continuam indo ao repositório do Bryan (issue primeiro).
- **Consequência:** (a) faz o vigia abrir a issue de verdade. (b) perde o aviso. (c) abre uma fila que você precisa atender; os modelos de issue já existem em `.github/ISSUE_TEMPLATE/`.
- **Bloqueia:** nada (o vigia tem plano B); ligar Issues só deixa o aviso mais visível.

## 8. Já são seus, sem spec nova

- **G3 Windows:** basta o aviso "não testado no Windows" (o README já traz) ou você exige uma execução real? Recomendo o aviso para o v0.2.0 e a execução em v0.2.1 (o README já diz isso).
- **Lista privada de nomes de empresa:** rodar a varredura antes de publicar. Recomendo rodar antes de tornar o fork público.
- **Tornar o fork público:** só depois da mensagem ao Bryan ([MENSAGEM-BRYAN](MENSAGEM-BRYAN.md)). Sua regra de 2026-11-26: nada é criado ou publicado antes do seu sim.
- **Conferir o plugin (G4):** rodar `claude plugin validate .` onde o `claude` existe.
