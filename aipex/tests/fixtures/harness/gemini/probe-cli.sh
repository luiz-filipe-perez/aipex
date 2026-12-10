#!/bin/sh
# Live probe (run inside `agentop run --rm -- sh <this file> <gemini.js>`): throwaway HOME and project, no login, no model call.
# Prints `gemini skills list --all`, `gemini extensions validate` and `gemini mcp list` for an untrusted and a trusted folder.
set -u
G="node $1"; H=$HOME; flt() { sed -e "s#$H#<tmp>#g" -e "s#/[^ ]*/gemini-cli/bundle#<bundle>#g" | grep -v "^    at \|^  code:\|^  data:\|^}$\|MCP error\|^Ripgrep\|MCP context refresh\|Scheduling MCP"; }; export GEMINI_CLI_HOME=$H
P=$H/proj; mkdir -p $P/.gemini/agents $P/.gemini/skills/gem-skill $P/.agents/skills/shared-skill $H/.gemini
cd $P; git init -q 2>/dev/null
cat > .gemini/settings.json <<'J'
{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"echo session-start"}]}],"BeforeTool":[{"matcher":"run_shell_command","hooks":[{"type":"command","command":"echo before-tool","timeout":5000}]}]},"mcpServers":{"demo":{"command":"echo","args":["x"]}}}
J
printf -- '---\nname: demo-agent\ndescription: Demo agent\nmodel: gemini-demo-model\ntools:\n  - read_file\n---\nDo the demo.\n' > .gemini/agents/demo-agent.md
printf -- '---\nname: gem-skill\ndescription: Gemini root skill.\n---\nBody.\n' > .gemini/skills/gem-skill/SKILL.md
printf -- '---\nname: shared-skill\ndescription: Shared root skill.\n---\nBody.\n' > .agents/skills/shared-skill/SKILL.md
mkdir -p $H/ext/hooks; printf '{"name":"demo-ext","version":"1.0.0"}\n' > $H/ext/gemini-extension.json
for mode in untrusted trusted; do
  if [ $mode = trusted ]; then printf '{"%s":"TRUST_FOLDER"}\n' "$P" > $H/.gemini/trustedFolders.json; fi
  echo "=== $mode: skills list --all"; $G skills list --all 2>&1 | flt
  echo "=== $mode: mcp list"; $G mcp list 2>&1 | flt
done
echo "=== extensions validate"; $G extensions validate $H/ext 2>&1 | flt
echo "=== extensions list"; $G extensions list 2>&1 | flt
