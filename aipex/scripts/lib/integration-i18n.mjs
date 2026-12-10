// Spec 046 F5: the printable lines of the integration report, in en, pt and es. Only fixed words and counts go in; nothing from the
// person's files (no server names, no env values, no paths) is ever interpolated here.
import { trustNotice } from './native-hook-core.mjs';

const T = {
  en: {
    title: 'Integration', state: { absent: 'not installed', partial: 'incomplete', malformed: 'needs repair', complete: 'complete' },
    cli: (c) => (c.state === 'absent' ? 'CLI not found (skipped)' : c.version ? `CLI ${c.version}` : 'CLI version unknown'),
    instr: (i) => `instructions ${({ present: 'present', missing: 'missing', malformed: 'malformed' })[i.state]} (${i.file})`,
    plugin: (p) => (p.enabled ? 'plugin enabled' : 'plugin not found'),
    hooks: (x) => `hooks ${({ installed: 'installed', missing: 'missing', malformed: 'malformed', 'not-applicable': 'not applicable' })[x.state]}${x.state === 'installed' ? `, folder ${({ trusted: 'trusted', 'not-trusted': 'not trusted', unknown: 'trust unknown' })[x.trust]}, ${x.sessionStart === 'live' ? 'session start proven live' : 'not proven live'}` : ''}`,
    roles: (a, s) => `${a.count} agent file(s)${a.models.length ? ` (models: ${a.models.join(', ')})` : ''}, ${s} skill(s)`,
    inv: (i) => `${i.mcpServers} MCP server(s)${i.plugins === null ? '' : `, ${i.plugins} plugin(s)`}${i.unreadable ? ', some config unreadable' : ''}`,
    git: (g) => `git hooks ${({ off: 'off', on: 'on', drift: 'drifted', stopped: 'stopped', 'no-repository': 'no repository', unknown: 'unknown' })[g.state]}${g.hooksPath ? ` (${g.hooksPath})` : ''}`,
    next: 'Next',
    summary: { ok: 'Integration: ok', attention: 'Integration: attention' },
    noWs: 'No AIPe workspace here: only your user settings were read.',
    step: {
      REPAIR: (f, c) => `fix or delete ${f}, then run ${c}`,
      FILE: (f) => `fix or delete ${f} (this block is shared by several harnesses; nothing here installs Codex)`,
      MANIFEST: (f, c) => `fix the AIPEx ownership record ${f} by hand (do not just delete it), then run ${c}`,
      REINSTALL: (f, c) => `the AIPEx entries are gone from ${f} and the installer will not add them back silently: run ${c}`,
      EDITED: (f, c) => `the AIPEx entry in ${f} was edited by hand: delete that entry (or restore it), then run ${c}`,
    },
    then: ', then ', shim: ' (if this is the last harness installed here, uninstalling also removes the `aipex` command you installed with --install: then run the second command with the installer you used the first time)',
  },
  pt: {
    title: 'Integração', state: { absent: 'não instalado', partial: 'incompleto', malformed: 'precisa de reparo', complete: 'completo' },
    cli: (c) => (c.state === 'absent' ? 'CLI não encontrada (ignorada)' : c.version ? `CLI ${c.version}` : 'versão da CLI desconhecida'),
    instr: (i) => `instruções ${({ present: 'presentes', missing: 'ausentes', malformed: 'malformadas' })[i.state]} (${i.file})`,
    plugin: (p) => (p.enabled ? 'plugin ativo' : 'plugin não encontrado'),
    hooks: (x) => `hooks ${({ installed: 'instalados', missing: 'ausentes', malformed: 'malformados', 'not-applicable': 'não se aplicam' })[x.state]}${x.state === 'installed' ? `, pasta ${({ trusted: 'confiável', 'not-trusted': 'não confiável', unknown: 'com confiança desconhecida' })[x.trust]}, ${x.sessionStart === 'live' ? 'início de sessão provado ao vivo' : 'não provados ao vivo'}` : ''}`,
    roles: (a, s) => `${a.count} arquivo(s) de agente${a.models.length ? ` (modelos: ${a.models.join(', ')})` : ''}, ${s} skill(s)`,
    inv: (i) => `${i.mcpServers} servidor(es) MCP${i.plugins === null ? '' : `, ${i.plugins} plugin(s)`}${i.unreadable ? ', alguma configuração ilegível' : ''}`,
    git: (g) => `hooks do git ${({ off: 'desligados', on: 'ligados', drift: 'desviados', stopped: 'parados', 'no-repository': 'sem repositório', unknown: 'desconhecidos' })[g.state]}${g.hooksPath ? ` (${g.hooksPath})` : ''}`,
    next: 'Próximo passo',
    summary: { ok: 'Integração: ok', attention: 'Integração: atenção' },
    noWs: 'Não há workspace do AIPe aqui: só as suas configurações de usuário foram lidas.',
    step: {
      REPAIR: (f, c) => `conserte ou apague ${f} e rode ${c}`,
      FILE: (f) => `conserte ou apague ${f} (este bloco é compartilhado por vários harnesses; nada aqui instala o Codex)`,
      MANIFEST: (f, c) => `conserte à mão o registro de posse do AIPEx ${f} (não basta apagar) e rode ${c}`,
      REINSTALL: (f, c) => `as entradas do AIPEx sumiram de ${f} e o instalador não as recoloca em silêncio: rode ${c}`,
      EDITED: (f, c) => `a entrada do AIPEx em ${f} foi editada à mão: apague essa entrada (ou restaure) e rode ${c}`,
    },
    then: ' e depois ', shim: ' (se este for o último harness instalado aqui, desinstalar também remove o comando `aipex` instalado com --install: rode então o segundo comando pelo instalador que você usou da primeira vez)',
  },
  es: {
    title: 'Integración', state: { absent: 'no instalado', partial: 'incompleto', malformed: 'necesita reparación', complete: 'completo' },
    cli: (c) => (c.state === 'absent' ? 'CLI no encontrada (omitida)' : c.version ? `CLI ${c.version}` : 'versión de la CLI desconocida'),
    instr: (i) => `instrucciones ${({ present: 'presentes', missing: 'ausentes', malformed: 'mal formadas' })[i.state]} (${i.file})`,
    plugin: (p) => (p.enabled ? 'plugin activo' : 'plugin no encontrado'),
    hooks: (x) => `hooks ${({ installed: 'instalados', missing: 'ausentes', malformed: 'mal formados', 'not-applicable': 'no aplican' })[x.state]}${x.state === 'installed' ? `, carpeta ${({ trusted: 'de confianza', 'not-trusted': 'sin confianza', unknown: 'con confianza desconocida' })[x.trust]}, ${x.sessionStart === 'live' ? 'inicio de sesión probado en vivo' : 'no probados en vivo'}` : ''}`,
    roles: (a, s) => `${a.count} archivo(s) de agente${a.models.length ? ` (modelos: ${a.models.join(', ')})` : ''}, ${s} skill(s)`,
    inv: (i) => `${i.mcpServers} servidor(es) MCP${i.plugins === null ? '' : `, ${i.plugins} plugin(s)`}${i.unreadable ? ', alguna configuración ilegible' : ''}`,
    git: (g) => `hooks de git ${({ off: 'apagados', on: 'encendidos', drift: 'desviados', stopped: 'detenidos', 'no-repository': 'sin repositorio', unknown: 'desconocidos' })[g.state]}${g.hooksPath ? ` (${g.hooksPath})` : ''}`,
    next: 'Siguiente paso',
    summary: { ok: 'Integración: ok', attention: 'Integración: atención' },
    noWs: 'No hay workspace de AIPe aquí: solo se leyeron tus ajustes de usuario.',
    step: {
      REPAIR: (f, c) => `corrige o elimina ${f} y ejecuta ${c}`,
      FILE: (f) => `corrige o elimina ${f} (este bloque lo comparten varios harnesses; nada aquí instala Codex)`,
      MANIFEST: (f, c) => `corrige a mano el registro de propiedad de AIPEx ${f} (no basta con borrarlo) y ejecuta ${c}`,
      REINSTALL: (f, c) => `las entradas de AIPEx ya no están en ${f} y el instalador no las vuelve a poner en silencio: ejecuta ${c}`,
      EDITED: (f, c) => `la entrada de AIPEx en ${f} se editó a mano: elimina esa entrada (o restáurala) y ejecuta ${c}`,
    },
    then: ' y después ', shim: ' (si este es el último harness instalado aquí, desinstalar también quita el comando `aipex` instalado con --install: ejecuta entonces el segundo comando con el instalador que usaste la primera vez)',
  },
};

/** One remedy as a printable sentence: a command, or the manual step naming the file(s) and the command(s) to run after it. */
export function nextText(n, lang = 'en') {
  const t = T[lang] || T.en;
  if (n.id === 'TRUST') return trustNotice(n.harness, lang);
  if (n.cmd) return n.cmd;
  return `${t.step[n.id](n.files.join(', '), n.cmds.map((c) => `\`${c}\``).join(t.then))}${n.cmds.length > 1 ? t.shim : ''}.`;
}

/** The summary line then one line per harness, then the git line and one `Next:` line per remedy, in `lang`. */
export function integrationLines(rep, lang = 'en') {
  const t = T[lang] || T.en;
  const out = [t.summary[rep.summary.state]];
  if (!rep.workspace) out.push(t.noWs);
  for (const h of Object.values(rep.harnesses)) {
    const parts = [t.cli(h.cli), h.plugin ? t.plugin(h.plugin) : null];
    if (h.state !== 'absent' || h.instruction.state !== 'missing') parts.push(t.instr(h.instruction));
    if (h.hooks.state !== 'not-applicable') parts.push(t.hooks(h.hooks));
    if (h.agents.count !== null && (h.agents.count || h.skills)) parts.push(t.roles(h.agents, h.skills));
    parts.push(t.inv(h.inventory));
    out.push(`${h.harness}: ${t.state[h.state]}; ${parts.filter(Boolean).join('; ')}.`);
  }
  out.push(`git: ${t.git(rep.git)}.`);
  for (const h of Object.values(rep.harnesses)) for (const n of h.next) out.push(`${t.next}: ${nextText(n, lang)}`);
  return out;
}

/** The one-line form status prints per harness that is not simply absent. */
export function integrationStatusLines(rep, lang = 'en') {
  const t = T[lang] || T.en;
  return Object.values(rep.harnesses).filter((h) => h.state !== 'absent').map((h) => `${h.harness}: ${t.state[h.state]}; ${t.cli(h.cli)}; ${t.inv(h.inventory)}.`);
}
