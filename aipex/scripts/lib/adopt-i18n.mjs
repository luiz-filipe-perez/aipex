import { pick, msgObj } from './common-i18n.mjs';
// Spec 045: messages of `aipex adopt`. Each entry is [en, pt, es].
const M = {
  USAGE: [
    'usage: aipex adopt <folder> [--to <destination>] [--dry-run] [--json] [--lang en|es|pt]\n       aipex adopt --undo <record> [--dry-run] [--json]',
    'uso: aipex adopt <pasta> [--to <destino>] [--dry-run] [--json] [--lang en|es|pt]\n       aipex adopt --undo <registro> [--dry-run] [--json]',
    'uso: aipex adopt <carpeta> [--to <destino>] [--dry-run] [--json] [--lang en|es|pt]\n       aipex adopt --undo <registro> [--dry-run] [--json]',
  ],
  NO_PREFIX: [
    'The folder name does not start with `aipe-`, so there is no default name: say where it goes with --to <destination>.',
    'O nome da pasta não começa com `aipe-`, então não há nome padrão: diga o destino com --to <destino>.',
    'El nombre de la carpeta no empieza con `aipe-`, así que no hay nombre por defecto: indica el destino con --to <destino>.',
  ],
  SOURCE_MISSING: ['Not a folder: {path}', 'Não é uma pasta: {path}', 'No es una carpeta: {path}'],
  SOURCE_IS_LINK: [
    'Refused: {path} is already a symbolic link (it may be adopted already). Nothing was changed.',
    'Recusado: {path} já é um link simbólico (talvez já tenha sido adotada). Nada foi alterado.',
    'Rechazado: {path} ya es un enlace simbólico (quizá ya fue adoptada). No se cambió nada.',
  ],
  DEST_EXISTS: [
    'Refused: the destination already exists: {path}. Nothing was changed.',
    'Recusado: o destino já existe: {path}. Nada foi alterado.',
    'Rechazado: el destino ya existe: {path}. No se cambió nada.',
  ],
  DEST_PARENT_MISSING: [
    'Refused: the folder that would hold the destination does not exist: {path}.',
    'Recusado: a pasta que conteria o destino não existe: {path}.',
    'Rechazado: la carpeta que contendría el destino no existe: {path}.',
  ],
  DEST_INSIDE: [
    'Refused: the destination is inside the source folder, or the source inside the destination.',
    'Recusado: o destino está dentro da pasta de origem, ou a origem dentro do destino.',
    'Rechazado: el destino está dentro de la carpeta de origen, o el origen dentro del destino.',
  ],
  CROSS_FS: [
    'Refused: source and destination are on different file systems, so the move would copy the whole folder instead of renaming it.',
    'Recusado: origem e destino estão em sistemas de arquivos diferentes, então o move copiaria a pasta inteira em vez de renomear.',
    'Rechazado: origen y destino están en sistemas de archivos distintos, así que el movimiento copiaría toda la carpeta en vez de renombrarla.',
  ],
  WORKTREE_ALREADY_BROKEN: [
    'Refused: a worktree of {repo} is already broken before the adoption (its folder is gone): {list}. Check it, then run `git -C {repo} worktree prune` and try again.',
    'Recusado: um worktree de {repo} já está quebrado antes da adoção (a pasta dele sumiu): {list}. Confira, rode `git -C {repo} worktree prune` e tente de novo.',
    'Rechazado: un worktree de {repo} ya está roto antes de la adopción (su carpeta no existe): {list}. Revísalo, ejecuta `git -C {repo} worktree prune` y vuelve a intentar.',
  ],
  LIVE_PROCESS: [
    'Refused: {n} running process(es) have their working folder inside {path} ({list}). Close those sessions and run it again.',
    'Recusado: {n} processo(s) em execução têm a pasta de trabalho dentro de {path} ({list}). Feche essas sessões e rode de novo.',
    'Rechazado: {n} proceso(s) en ejecución tienen su carpeta de trabajo dentro de {path} ({list}). Cierra esas sesiones y vuelve a ejecutar.',
  ],
  LIVE_PROCESS_SHELL: [
    'Refused: your own shell (or the program that started this command) is inside {path} ({list}). Run it from outside the folder, for example from your home folder with the full path.',
    'Recusado: o seu próprio terminal (ou o programa que iniciou este comando) está dentro de {path} ({list}). Rode de fora da pasta, por exemplo da sua pasta pessoal com o caminho completo.',
    'Rechazado: tu propia terminal (o el programa que inició este comando) está dentro de {path} ({list}). Ejecútalo desde fuera de la carpeta, por ejemplo desde tu carpeta personal con la ruta completa.',
  ],
  H_UNDECIDED: [
    'History folders that may belong to a subfolder but name no working folder (left as they are, decide by hand):',
    'Pastas de histórico que podem ser de uma subpasta mas não dizem a pasta de trabalho (ficam como estão, decida à mão):',
    'Carpetas de historial que quizá son de una subcarpeta pero no indican la carpeta de trabajo (se quedan como están, decide a mano):',
  ],
  HIST_UNDECIDED: [
    '  undecided: {dir}/{from}',
    '  indecisa: {dir}/{from}',
    '  sin decidir: {dir}/{from}',
  ],
  HIST_SKIPPED_NOW: [
    'History folder not renamed, the new name already exists: {dir}/{from} (kept as it was)',
    'Pasta de histórico não renomeada, o nome novo já existe: {dir}/{from} (ficou como estava)',
    'Carpeta de historial no renombrada, el nombre nuevo ya existe: {dir}/{from} (quedó como estaba)',
  ],
  UNDO_HIST_SKIPPED: [
    'History folder NOT restored (both names exist or neither does): {dir}/{from}. Check it by hand.',
    'Pasta de histórico NÃO restaurada (os dois nomes existem ou nenhum existe): {dir}/{from}. Confira à mão.',
    'Carpeta de historial NO restaurada (existen los dos nombres o ninguno): {dir}/{from}. Revísala a mano.',
  ],
  UNDO_INCOMPLETE: [
    'Undo incomplete, these were not put back: {what}. Record: {record}',
    'Desfazer incompleto, estes não voltaram: {what}. Registro: {record}',
    'Deshacer incompleto, estos no volvieron: {what}. Registro: {record}',
  ],
  H_DRY: ['[dry-run] nothing was written.', '[simulação] nada foi gravado.', '[simulacro] no se escribió nada.'],
  H_MOVE: ['Move: {from} -> {to} (same file system: {same})', 'Mover: {from} -> {to} (mesmo sistema de arquivos: {same})', 'Mover: {from} -> {to} (mismo sistema de archivos: {same})'],
  YES: ['yes', 'sim', 'sí'],
  NO: ['no', 'não', 'no'],
  H_LINK: ['Link: {from} -> {to} (the old path keeps working)', 'Link: {from} -> {to} (o caminho antigo continua funcionando)', 'Enlace: {from} -> {to} (la ruta antigua sigue funcionando)'],
  H_WT: [
    'Worktrees of the repositories in the folder (inside or outside it), repaired with `git worktree repair` and checked one by one:',
    'Worktrees dos repositórios da pasta (dentro ou fora dela), reparados com `git worktree repair` e conferidos um a um:',
    'Worktrees de los repositorios de la carpeta (dentro o fuera de ella), reparados con `git worktree repair` y comprobados uno a uno:',
  ],
  H_LINKED: [
    'Repositories inside the folder that are linked worktrees of a repository outside it (repaired the same way):',
    'Repositórios dentro da pasta que são worktrees ligados a um repositório fora dela (reparados do mesmo jeito):',
    'Repositorios dentro de la carpeta que son worktrees enlazados a un repositorio fuera de ella (reparados igual):',
  ],
  H_HIST: ['Assistant history folders to rename:', 'Pastas de histórico do assistente a renomear:', 'Carpetas de historial del asistente a renombrar:'],
  HIST_SKIP: [
    '  skipped, the new name already exists: {dir}/{from}',
    '  pulada, o nome novo já existe: {dir}/{from}',
    '  omitida, el nombre nuevo ya existe: {dir}/{from}',
  ],
  H_CJSON: [
    'Assistant settings files: project keys copied to the new path (the old keys stay; the file is backed up first):',
    'Arquivos de configuração do assistente: chaves de projeto copiadas para o caminho novo (as antigas ficam; o arquivo recebe backup antes):',
    'Archivos de configuración del asistente: claves de proyecto copiadas a la ruta nueva (las antiguas se quedan; el archivo se respalda antes):',
  ],
  H_REFS: [
    'Mentions of the old path (only listed, never edited; the link keeps them working):',
    'Menções ao caminho antigo (só listadas, nunca editadas; o link mantém tudo funcionando):',
    'Menciones de la ruta antigua (solo se listan, nunca se editan; el enlace las mantiene funcionando):',
  ],
  H_PROC: ['Running processes inside the folder:', 'Processos em execução dentro da pasta:', 'Procesos en ejecución dentro de la carpeta:'],
  NONE: ['  none', '  nenhum', '  ninguno'],
  PROC_UNCHECKED: [
    '  not checked: this system has no /proc, so close every session that uses the folder yourself',
    '  não verificado: este sistema não tem /proc, então feche você mesmo toda sessão que usa a pasta',
    '  sin comprobar: este sistema no tiene /proc, así que cierra tú mismo toda sesión que use la carpeta',
  ],
  KEYS: ['{n} key(s)', '{n} chave(s)', '{n} clave(s)'],
  H_WOULD_REFUSE: ['This would be refused:', 'Isto seria recusado:', 'Esto sería rechazado:'],
  APPLIED: [
    'Done: {from} is now {to}; the old path is a link to it. Record: {record}\nTo go back: aipex adopt --undo {record}',
    'Pronto: {from} agora é {to}; o caminho antigo é um link para ela. Registro: {record}\nPara voltar: aipex adopt --undo {record}',
    'Listo: {from} ahora es {to}; la ruta antigua es un enlace a ella. Registro: {record}\nPara volver: aipex adopt --undo {record}',
  ],
  FAILED: [
    'Failed at step {step}: {reason}. The steps already done were undone.',
    'Falhou no passo {step}: {reason}. Os passos já feitos foram desfeitos.',
    'Falló en el paso {step}: {reason}. Los pasos ya hechos se deshicieron.',
  ],
  FAILED_PARTIAL: [
    'Some steps could not be undone ({what}); the record keeps the details: {record}',
    'Alguns passos não puderam ser desfeitos ({what}); o registro guarda os detalhes: {record}',
    'Algunos pasos no se pudieron deshacer ({what}); el registro guarda los detalles: {record}',
  ],
  UNDO_BAD_RECORD: ['Not an adopt record: {path}', 'Não é um registro do adopt: {path}', 'No es un registro de adopt: {path}'],
  UNDO_ALREADY: ['This record was already undone.', 'Este registro já foi desfeito.', 'Este registro ya se deshizo.'],
  UNDO_NOT_LINK: [
    'Refused: {path} is not the link this record created. Nothing was changed.',
    'Recusado: {path} não é o link que este registro criou. Nada foi alterado.',
    'Rechazado: {path} no es el enlace que creó este registro. No se cambió nada.',
  ],
  UNDO_DEST_MISSING: [
    'Refused: the adopted folder is gone: {path}. Nothing was changed.',
    'Recusado: a pasta adotada não existe mais: {path}. Nada foi alterado.',
    'Rechazado: la carpeta adoptada ya no existe: {path}. No se cambió nada.',
  ],
  UNDO_PLAN: ['Undo plan (reverse order):', 'Plano para desfazer (ordem inversa):', 'Plan para deshacer (orden inversa):'],
  UNDO_STEP: ['  undo {step}', '  desfazer {step}', '  deshacer {step}'],
  UNDO_DONE: ['Undone: {to} is back at {from}.', 'Desfeito: {to} voltou para {from}.', 'Deshecho: {to} volvió a {from}.'],
  UNDO_CJSON_CHANGED: [
    'This settings file changed after the adoption, so it was left as it is: {file}',
    'Este arquivo de configuração mudou depois da adoção, então foi deixado como está: {file}',
    'Este archivo de configuración cambió después de la adopción, así que se dejó como está: {file}',
  ],
  STEP_move: ['move the folder back', 'mover a pasta de volta', 'devolver la carpeta'],
  STEP_link: ['remove the link', 'remover o link', 'quitar el enlace'],
  STEP_worktrees: ['repair worktrees', 'reparar worktrees', 'reparar worktrees'],
  STEP_history: ['rename history folders back', 'renomear as pastas de histórico de volta', 'renombrar de vuelta las carpetas de historial'],
  STEP_claudejson: ['restore settings files', 'restaurar os arquivos de configuração', 'restaurar los archivos de configuración'],
  HINT: [
    'Tip: this folder is named aipe-*. To rename it to aipex-* without breaking paths or history, preview with: aipex adopt {dir} --dry-run',
    'Dica: esta pasta se chama aipe-*. Para renomeá-la para aipex-* sem quebrar caminhos nem histórico, veja antes com: aipex adopt {dir} --dry-run',
    'Consejo: esta carpeta se llama aipe-*. Para renombrarla a aipex-* sin romper rutas ni historial, míralo antes con: aipex adopt {dir} --dry-run',
  ],
};
export const ADOPT_IDS = Object.keys(M);
export const adoptTable = M;
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
export const adoptText = (id, lang = 'en', vars = {}) => fill(pick(M[id] || [id, id, id], lang), vars);
export const adoptMessage = (id, vars = {}) => msgObj(M[id] || [id, id, id], (s) => fill(s, vars));
