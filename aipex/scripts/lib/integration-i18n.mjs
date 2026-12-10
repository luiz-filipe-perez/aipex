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
    nextCmd: (n) => n.cmd,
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
    nextCmd: (n) => n.cmd,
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
    nextCmd: (n) => n.cmd,
  },
};

/** The summary line then one line per harness, then the git line and one `Next:` line per remedy, in `lang`. */
export function integrationLines(rep, lang = 'en') {
  const t = T[lang] || T.en;
  const out = [t.summary[rep.summary.state]];
  for (const h of Object.values(rep.harnesses)) {
    const parts = [t.cli(h.cli), h.plugin ? t.plugin(h.plugin) : null];
    if (h.state !== 'absent' || h.instruction.state !== 'missing') parts.push(t.instr(h.instruction));
    if (h.hooks.state !== 'not-applicable') parts.push(t.hooks(h.hooks));
    if (h.agents.count !== null && (h.agents.count || h.skills)) parts.push(t.roles(h.agents, h.skills));
    parts.push(t.inv(h.inventory));
    out.push(`${h.harness}: ${t.state[h.state]}; ${parts.filter(Boolean).join('; ')}.`);
  }
  out.push(`git: ${t.git(rep.git)}.`);
  for (const h of Object.values(rep.harnesses)) for (const n of h.next) out.push(`${t.next}: ${n.manual ? trustNotice(n.harness, lang) : t.nextCmd(n)}`);
  return out;
}

/** The one-line form status prints per harness that is not simply absent. */
export function integrationStatusLines(rep, lang = 'en') {
  const t = T[lang] || T.en;
  return Object.values(rep.harnesses).filter((h) => h.state !== 'absent').map((h) => `${h.harness}: ${t.state[h.state]}; ${t.cli(h.cli)}; ${t.inv(h.inventory)}.`);
}
