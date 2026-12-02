# Rascunho: mensagem para o Bryan (autor do AIPe)

Rascunho seu, para você ajustar e enviar. **Nada foi enviado.** Segundo a decisão de 2026-11-26 ([029](../../specs/029-fork-of-aipe.md) §12 item 8), a mensagem vai **antes** de o fork ficar público; depois, uma issue antes do primeiro PR.
**Atenção:** o fork já está público (desde 2026-12-01), então o tom "antes de ficar pública" abaixo precisa ser ajustado por você: troque por "o fork já está no ar, queria te contar".

---

Oi, Bryan, tudo bem?

Sou o [seu nome]. Uso o AIPe no dia a dia e gosto muito dele. Queria te contar uma coisa para você não ser pego de surpresa: [ajuste conforme a nota acima].

**O que fiz.** Criei o **AIPEx** (AIPe eXtended): um complemento que se instala em cima do AIPe e adiciona um roteador de modelos, controle de limites e gasto, liderança entre sessões e aprendizado por resultados. Ele fica num **fork público** do AIPe: o seu código está na raiz, sem mudar nada de funcionamento, e o meu fica só na pasta `aipex/`. O seu nome, a licença MIT e o crédito estão mantidos (arquivos `LICENSE` e `NOTICE`). O AIPEx também roda sem o AIPe; com o AIPe presente, só lê a pasta `.aipe/` e nunca escreve nela.

**O que você pode querer saber**
- **`UPSTREAM.md`** na raiz do fork diz qual versão sua estamos usando (hoje v1.19.0) e lista as 3 edições que fiz em arquivos seus: o `release.yml` só roda no seu repositório (para o fork nunca publicar nada com o seu nome), o `dependabot.yml` sem PRs automáticos e o `bunfig.toml` para o `bun test` não rodar os meus testes.
- **Um vigia diário** que só abre uma issue **no meu fork** quando você lança uma versão nova. Ele só lê, não manda nada para o seu repositório.
- **Sincronizo só com as suas tags**, com merge, nunca rebase. Antes de aceitar uma versão sua, um teste confere se algo que o AIPEx lê mudou (nome do binário, skills, hook de início de sessão).
- **Testes de tema instáveis no CI.** Ao rodar o CI do AIPe no fork, dois testes de tema falham de vez em quando, sem relação com as minhas mudanças. Os dois são `theme buttons set/remove data-theme; active button reflects current theme` e `ThemeToggle cycles data-theme dark -> light -> auto -> dark`; falharam em 3 de cerca de 7 execuções no GitHub Actions e passaram na repetição, sem mudança minha (só mexi na pasta `aipex/`). Não mexi neles. Se quiser, mando os logs.
- **Quero contribuir de volta**, com calma e só o que fizer sentido para você: começando por algo pequeno e genérico (por exemplo, o texto do método de checagem proporcional ou um auxiliar de teste), via issue primeiro e só depois PR. Se preferir que eu não faça isso, tudo bem também.

Se você tiver qualquer objeção ao fork, ao nome ou ao jeito como estou usando o AIPe, me fala e eu ajusto. O endereço é [link do fork, **só depois de decidir tornar público**].

Obrigado pelo AIPe!
[seu nome]
