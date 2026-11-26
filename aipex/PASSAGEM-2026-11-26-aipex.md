# Passagem AIPEx, 2026-11-26

Líder: sessão "[ LÍDER ] - AIPEx (líder)", tarefa t-cbb16d5ed3. Gerente: 6e24457a27 (só tokens/limites). Regra do PE: AIPEx só no Claude (Codex só uma vez, QA leve); nunca /model; fora das autorizações: tag/release, histórico do git (gate 5), push/PR, criar o fork.

## Estado (main local, tudo commitado, suíte 751/751)
- Fatias D (gasto/sync-upstream) e E (leitores de uso/valor): QA Claude + Codex, notas aplicadas, integradas na main.
- Spec 029 (fork do AIPe): aprovada pelo PE, respostas em §12. Teste de marketplace em subpasta: funciona (qa-reports/TESTE-MARKETPLACE-SUBPASTA.md). Fork NÃO criado: só quando o PE avisar.
- LICENSE/NOTICE/README declaram autoria mista, derivação do AIPe (MIT). README diz que o AIPEx roda sem AIPe. Spec 023 emendada: líderes usam Cortex, com autorização do gerente.
- Specs 030 (aprendizado `aipex learn`), 031 (adaptadores Cursor/Copilot/Kimi, sem verificação ao vivo), 032 (`aipex package gemini` v1): escritas, QA Opus, notas aplicadas, IMPLEMENTADAS e MESCLADAS na main (branches phase3/impl-030, impl-031, impl-032, integration-3, fix-learn). QA da integração: passa com notas, notas aplicadas.
- Sem workers vivos, sem WIP pendente. Worktrees em ~/aipex-wt/ (relatórios QA em ~/aipex-wt/qa-reports/).

## QA pendente
Nenhum. Teste de desempenho em tests/spend.test.mjs (limite 200ms) é instável sob carga; antigo, passa isolado.

## Pendências do PE (nada disso foi feito)
1. Criar o fork no GitHub (029), avisar o Bryan antes de ficar público; renomear o repo antigo.
2. Confirmar numa instalação real os binários/pastas de Cursor (cursor-agent, .cursor), Copilot, Kimi (031 P1).
3. Nome público do pacote, author/repository e publicação (032 Q5, Q7, passo 5).
4. Gate 5 de release: caminho local no histórico; sem isso sem tag v0.2.0.
5. Propostas pendentes: 030 Q2, Q5, Q8; sufixo -pkg.N.

## Próximos passos (quando liberar)
Fork 029: reescrever caminhos nas specs (§12 item 5), plano de 13 passos, teste do clone via GitHub depois do fork. 030 só liga com >=4 semanas e >=200 outcomes. Mover itens do ROADMAP §2 para §1 (030/031/032 feitos).
