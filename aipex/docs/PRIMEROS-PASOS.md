# AIPEx: instalación y primer uso

Para quien nunca ha visto AIPEx. Lleva unos 10 minutos. English: [GETTING-STARTED.md](GETTING-STARTED.md). Português: [GUIA-INICIO.md](GUIA-INICIO.md).

**Qué es:** un complemento que enseña a tus asistentes de código (Claude Code, Codex, Gemini…) a trabajar en equipo: roles (manager, líder, worker), elección de modelo por tarea y revisiones proporcionales al riesgo. Solo escribe en archivos que ves (listados abajo) y se desinstala solo.

**Idioma:** AIPEx te habla en español si tu terminal usa `LANG=es_MX.UTF-8`, `es_ES.UTF-8` o cualquier `es...`. Para forzarlo en un solo comando usa `--lang es`; para fijarlo siempre, `export AIPEX_LANG=es` en tu `~/.bashrc` o `~/.zshrc`. Con otro idioma habla inglés; `pt` es portugués de Brasil. Los nombres de comandos, flags, claves de configuración y códigos de error (`NO_TERMINAL`, `LAYOUT_OLD`…) son los mismos en los tres idiomas, y `--json` siempre trae `message_en`, `message_es` y `message_pt`.

## Índice

1. [Qué necesitas](#1-qué-necesitas)
2. [Descargar](#2-descargar)
3. [Instalar](#3-instalar)
4. [Poner el comando `aipex` en el PATH](#4-poner-el-comando-aipex-en-el-path)
5. [Preparar la carpeta de trabajo](#5-preparar-la-carpeta-de-trabajo)
6. [Responder el `init`](#6-responder-el-init)
7. [Comprobar que funciona](#7-comprobar-que-funciona)
8. [Primer uso](#8-primer-uso)
9. [Desinstalar](#9-desinstalar)
10. [Problemas comunes](#10-problemas-comunes)
11. [Probado en](#11-probado-en)

## 1. Qué necesitas

- Probado en Linux. macOS debería funcionar, pero no se ha probado. Windows: la suite de pruebas pasa en Windows; algunas funciones no están disponibles allí (consulta las [notas de la 1.0.0](../CHANGELOG.md)).
- **Node 18 o más nuevo** y **git**. Compruébalo: `node --version` y `git --version`.
- Al menos un asistente instalado (Claude Code, Codex o Gemini CLI) si quieres usarlo de verdad. Para solo conocerlo, no hace falta.

No hay `npm install` de dependencias: AIPEx no usa ninguna.

## 2. Descargar

```bash
git clone https://github.com/luiz-filipe-perez/aipex
cd aipex
```

AIPEx vive en la carpeta `aipex/` dentro del clon. Los comandos de abajo parten de la carpeta del clon. El `README.md` de la raíz del clon es de AIPe; AIPEx empieza en [aipex/README.md](../README.md).

## 3. Instalar

Primero un ensayo, que no escribe nada:

```bash
node aipex/install.mjs --dry-run --workspace ~/mi-proyecto --harness codex
```

Después de verdad. Elige tu asistente en `--harness` (`claude`, `codex`, `gemini`, varios separados por coma, o `auto` para tomar los que ya existen en la máquina):

```bash
node aipex/install.mjs --workspace ~/mi-proyecto --harness codex
```

Qué hace esto, y solo esto:

- escribe un bloque entre `<!-- aipex:begin -->` y `<!-- aipex:end -->` en `AGENTS.md` (Codex) o `GEMINI.md` (Gemini) dentro de `~/mi-proyecto`;
- copia el método a `~/.aipex/runtime/<versión>/`;
- si `~/mi-proyecto` es un repositorio git, añade un bloque al hook `pre-commit` (nunca sobrescribe lo que ya existe);
- con `--harness claude`, **no** instala el plugin solo si el comando `claude` no está en el PATH: imprime los comandos del plugin para que los ejecutes tú:

```bash
claude plugin marketplace add luiz-filipe-perez/aipex
claude plugin install aipex@aipex --scope user
```

Ejecutarlo de nuevo es seguro: nada se duplica. El mensaje `No se encontró el workspace de AIPe (no hay .aipe/ aquí)` es normal; AIPe es opcional.

> Sin `--workspace`, el instalador usa la **carpeta actual**. Ejecútalo siempre desde dentro de tu proyecto o pasa `--workspace`; si no, escribe el `AGENTS.md` donde estés.

### Canal estable: instalar una release, actualizar, volver

Para el trabajo diario usa una release etiquetada (`main` es desarrollo). Necesita `git`. La release más nueva, o una exacta con `--ref aipex-v1.0.0`:

```
node aipex/install.mjs --ref latest --workspace ~/mi-proyecto --harness codex
```

**Actualizar:** ejecuta el mismo comando otra vez; si hay una release más nueva, se instala. Antes de escribir nada sobre una instalación existente, AIPEx copia tu estado (config, límites, registro, diario, aprobaciones, pistas, pisos aprendidos, manifiesto) a `~/.aipex/backups/<fecha-hora>-from-<versión>/` y conserva las tres más nuevas. El runtime antiguo nunca se sobrescribe: queda junto al nuevo. `aipex --version` dice qué versión y release usas.

**Volver:** `node aipex/install.mjs --rollback --workspace ~/mi-proyecto --harness codex` (con `--dry-run` para verlo antes). Apunta la guarda de pre-commit, el pin del runtime y el atajo `aipex` al runtime anterior. Tu estado se deja como está; añade `--with-state` para restaurar también la copia más nueva (el estado actual se guarda antes). Sin nada anterior, lo dice y no escribe nada.

**Plugin de Claude:** la forma `claude plugin marketplace add dueño/repo#<tag>` fija el plugin a una etiqueta, y el instalador la imprime así cuando corre desde una release. Desde un checkout sigue la rama por defecto. Detalles: [spec 044](../specs/044-safe-updates.md) R13.

## 4. Poner el comando `aipex` en el PATH

Hasta aquí usas `node aipex/install.mjs <comando>`. Para escribir solo `aipex`:

```bash
npm install -g --prefix ~/.local ./aipex
export PATH="$HOME/.local/bin:$PATH"     # pon esta línea en ~/.bashrc o ~/.zshrc
aipex status
```

Esto crea `aipex`, `aipex-role` y `aipex-resolve` en `~/.local/bin`. Si prefieres no instalar globalmente, usa `node aipex/install.mjs status` en lugar de `aipex status` en todo lo que sigue.

## 5. Preparar la carpeta de trabajo

Entra en tu proyecto (un repositorio git) y ejecuta una vez:

```bash
cd ~/mi-proyecto
aipex migrate
```

El instalador del paso 3 ya migra tu carpeta personal, así que en un clon nuevo esto responde `Nada que hacer: la estructura 1 ya está aplicada.` (sin error). Ejecútalo igual: si aparece `Estructura: migración pendiente` en `aipex status` o `LAYOUT_OLD: La estructura del estado es antigua. Ejecuta aipex migrate ...` en `aipex route`, esto es lo que lo resuelve.

**Cambiar `aipe-*` por `aipex-*` (opcional).** Si la carpeta de tu proyecto se llama `aipe-<nombre>`, `aipex adopt <carpeta> --dry-run` lista lo que tocaría renombrarla a `aipex-<nombre>` (worktrees, historial del asistente, menciones de la ruta antigua, procesos en ejecución) y no escribe nada. `aipex adopt <carpeta>` hace el cambio, mantiene la ruta antigua como enlace y guarda un registro; `aipex adopt --undo <registro>` vuelve atrás. Cierra antes tus sesiones en esa carpeta.

## 6. Responder el `init`

El `init` pregunta, por cada asistente encontrado, **cómo se paga esa cuenta**. Nada viene marcado y no adivina. Escribe el número de la opción:

```bash
aipex init
```

- Ejecútalo en una terminal de verdad (necesita una persona; sin terminal se niega con `NO_TERMINAL`).
- Solo pregunta por los asistentes que **encuentra en la máquina** (el comando `claude`, `codex`, `gemini`… debe estar en el PATH; solo la carpeta `~/.claude` o `~/.codex` no basta). Sin ningún comando en el PATH, el `init` escribe solo la política y pregunta `¿Guardar estas respuestas? (s/N)` sin pregunta de cuenta; después `route` no tiene ninguna cuenta.
- Responde **todas** las preguntas, una por asistente. Una respuesta vacía o no válida cancela todo (`NO_ANSWER`, no se escribe nada).
- "No lo sé" es una respuesta válida, pero deja esa cuenta fuera de la elección de modelo.
- Al final muestra la lista de cambios y pregunta `¿Guardar estas respuestas? (s/N)`. Escribe `s`.

Las respuestas quedan en `~/.aipex/accounts.json` y `~/.aipex/policy.json`. Después cambia lo que quieras con `aipex init --edit`.

## 7. Comprobar que funciona

```bash
aipex status     # "Estado: ok" o "atención", con el motivo
aipex doctor     # lista problemas; "Ningún hallazgo." es lo ideal
aipex limits     # una línea por cuenta
```

Justo después del `init`, `aipex doctor` muestra `LIMITS_STALE` y `CAPACITY_UNKNOWN` como información y sale con 0: aún no hay lectura de uso, y es normal. No es un error de instalación: te está diciendo que no sabe cuánto has gastado ya. Para informar un valor que leíste en el panel del asistente: `aipex limits set <cuenta> --window 5h --used 45`.

## 8. Primer uso

**Pedir una elección de modelo** (ensayo, no escribe nada):

```bash
aipex route --kind docs --dry-run
```

Respuesta de ejemplo (cuenta de Claude): `docs -> claude sonnet medium (claude-mid, standard), approval none`. El catálogo que acompaña a AIPEx trae modelos para Claude, Codex y Gemini; con **solo** Cursor, Copilot o Kimi el `route` termina con `CATALOG_GAP` y código 13 (`MODEL_NULL`), y `aipex doctor` avisa `CATALOG_GAP`. Es lo esperado hasta que alguien complete el catálogo (`aipex catalog show|validate`, [README](../README.md)); no es un fallo de la instalación. Los tipos (`--kind`) aceptados: `hard-bug`, `design`, `merge`, `spec-impl`, `polish`, `mechanical`, `docs`, `sweep`, `probe`, `qa`, `review`. Detalles: [specs/010-router.md](../specs/010-router.md).

**Roles de sesión** (`aipex-role set|get`) solo funcionan en una carpeta con `.aipe/` (AIPe es opcional); sin ella el comando sale con código 3.

**Leer el método** que siguen tus asistentes: [method/README.md](../method/README.md). El bloque del `AGENTS.md` ya apunta a él.

**Ver la configuración vigente ahora:** `aipex config show --effective`. Cambiar: `aipex config set <clave> <valor>`.

Todo lo demás (límites, Cortex, traspaso de liderazgo, gastos) está en el [README](../README.md).

## 9. Desinstalar

```bash
node aipex/install.mjs --uninstall --workspace ~/mi-proyecto --harness codex
```

Quita solo lo que se añadió: los bloques gestionados (un `AGENTS.md` que solo tenía el bloque se elimina), el bloque del hook y `~/.aipex/runtime/<versión>/`. Tus respuestas en `~/.aipex/` se quedan (`conservado ...`); `--uninstall --purge` elimina también los archivos que escribió el instalador y que no tocaste.

## 10. Problemas comunes

| Qué aparece | Qué hacer |
|---|---|
| `aipex: opción desconocida: ...` | Una opción equivocada (por ejemplo `aipex init --x`) imprime el uso de ese comando. `aipex --help` lista todos los comandos; mira también el [README](../README.md). |
| `No se encontró la CLI claude. Ejecuta tú mismo estos comandos` | Instala Claude Code o ejecuta después los comandos impresos. |
| `LAYOUT_OLD: La estructura del estado es antigua` | `aipex migrate` en la carpeta del proyecto ([paso 5](#5-preparar-la-carpeta-de-trabajo)). |
| `NO_TERMINAL` en el `init` | Ejecuta `aipex init` directamente en una terminal. |
| `NO_ANSWER: No se dio ninguna respuesta` | Faltó responder una pregunta o escribiste algo fuera de las opciones; empieza de nuevo. |
| `NO_CANDIDATE ... HARNESS_UNPROFILED` en `route` | No se respondió ninguna cuenta. Ejecuta `aipex init`. |
| `aipex: command not found` | Haz el [paso 4](#4-poner-el-comando-aipex-en-el-path) o usa `node aipex/install.mjs`. |

## 11. Probado en

**Probado en: 2026-12-09, Linux (Ubuntu 24.04 en WSL2), Node v18.20.8 (el mínimo) y v24.16.0**, con `AIPEX_LANG=es` y una carpeta de usuario descartable: cada comando de este texto produjo los mensajes en español que aquí se citan (instalar con `--dry-run`, `migrate`, `status` antes y después del `init`, `init` sin terminal, un error de uso, un mensaje de aprobación). Probado en Linux. macOS debería funcionar, pero no se ha probado. Windows: la suite de pruebas pasa en Windows; algunas funciones no están disponibles allí (consulta las [notas de la 1.0.0](../CHANGELOG.md)). Si algo difiere, abre un issue. Lo que **no** se probó de verdad: `claude plugin marketplace add/install` (necesita tu cuenta y la red de GitHub; solo el ensayo `--dry-run`).

Los mismos pasos, con lo que se rompió en la primera prueba, están en el [GUIA-INICIO.md](GUIA-INICIO.md) (portugués) y en [OWNER/INSTALACAO-LIMPA.md](OWNER/INSTALACAO-LIMPA.md). Lo que aún confunde (defectos de producto) está en [ATRITOS.md](ATRITOS.md).
