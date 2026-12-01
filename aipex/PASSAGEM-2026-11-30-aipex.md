# Passagem AIPEx, 2026-11-30 (PAUSADO a pedido do PE)

Sucede PASSAGEM-2026-11-26-aipex.md (continua valendo para specs/pendências). Líder: tarefa t-cbb16d5ed3. Regras iguais: só Claude (Codex só QA leve), sem push/PR/tag/release sem sim do PE, ponytail em todo código, 1 linha de efeito do ponytail por entrega.

## Feito em 30/11
- Comparação AIPEx x AIPe v1.19.0 (público) entregue ao PE. Decisão do PE: fork sobre a base do AIPe, AIPEx em `aipex/`, instalador que traga os dois; o Bryan já sabe (PE avisa depois).
- Backup: tag local `pre-fork-2026-11-26` + `~/aipex-backup/aipex-pre-fork-2026-11-26.bundle`.
- Fork `luiz-filipe-perez/aipex-fork` já existia (público, em dia com o AIPe, vazio de AIPEx).
- Ensaio H1 (filter-repo --to-subdirectory-filter aipex + merge --allow-unrelated-histories): sem conflito, raiz idêntica ao upstream, `npm test` em aipex/ exit 0. Clone de trabalho: scratchpad `.../dry/fork` (descartável; venv do filter-repo em `.../fr`).
- Empurrado SÓ a ramificação `import/aipex-history` do fork (merge + commit que trava release.yml a `blpsoares/aipe` e zera dependabot). `main` do fork NÃO avançou.

## Pendente (nada feito além disso)
1. Avançar `main` do fork (ff para import/aipex-history): espera o sim do PE.
2. Gate 5: `/home/USER` está no histórico de aipex/ (commits 85759c1, a025181, specs 015/020); limpar antes da tag v0.2.0.
3. Reescrever caminhos nas specs (`scripts/` -> `aipex/scripts/`), emendar 029 e README (AIPe vem junto; instalador instala os dois), UPSTREAM.md, aipex-ci.yml, mover ROADMAP §2 -> §1.
4. Pendências do PE: mensagem ao Bryan, Cursor/Copilot/Kimi reais, nome público do pacote, 030 Q2/Q5/Q8, sufixo -pkg.N.

Sem workers vivos. Limite Claude sem folga para novos workers.
