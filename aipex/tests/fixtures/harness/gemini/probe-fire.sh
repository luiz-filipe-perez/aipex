#!/bin/sh
# Live probe (run inside `agentop run --rm -- sh <this file> <gemini.js>`): fires a REAL Gemini SessionStart hook in a throwaway HOME and a trusted
# throwaway folder, and prints what the CLI sent on the hook's stdin. No login and no owner key: the placeholder key below is not a credential, and
# the proxy points at a closed local port, so the CLI cannot reach the network; the hook fires at session start, before any model request.
set -u
H=$HOME; P=$H/proj; mkdir -p "$P/.gemini" "$H/.gemini"; cd "$P" || exit 1; git init -q 2>/dev/null
cat > .gemini/settings.json <<'J'
{"hooks":{"SessionStart":[{"hooks":[{"type":"command","name":"capture","command":"cat > $HOME/session-start.json; echo '{}'","timeout":10000}]}]}}
J
printf '{"%s":"TRUST_FOLDER"}\n' "$P" > "$H/.gemini/trustedFolders.json"
GEMINI_API_KEY=placeholder-not-a-key GEMINI_CLI_HOME=$H HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 timeout 15 node "$1" -p "hi" >/dev/null 2>&1
echo "--- stdin of the fired hook:"; sed -e "s#$H#<tmp>#g" "$H/session-start.json"; echo
