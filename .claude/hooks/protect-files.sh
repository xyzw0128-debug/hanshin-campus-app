#!/usr/bin/env bash
# PreToolUse: block edits to secrets, signing keys, and generated artifacts.
input=$(cat)
[ -z "$input" ] && { echo "Blocked edit: empty hook input" >&2; exit 2; }

if command -v jq >/dev/null 2>&1; then
  path=$(printf '%s' "$input" | jq -er 'if type != "object" then error("bad") else (.tool_input // {}) | if type != "object" then error("bad") else (.file_path // .notebook_path // "") | if type != "string" then error("bad") else . end end end' 2>/dev/null) \
    || { echo "Blocked edit: failed to parse hook input JSON" >&2; exit 2; }
elif command -v node >/dev/null 2>&1; then
  path=$(printf '%s' "$input" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
    if (!d || typeof d !== "object" || Array.isArray(d)) process.exit(1);
    const t = d.tool_input ?? {};
    if (!t || typeof t !== "object" || Array.isArray(t)) process.exit(1);
    const p = t.file_path ?? t.notebook_path ?? "";
    if (typeof p !== "string") process.exit(1);
    process.stdout.write(p);
  ' 2>/dev/null) \
    || { echo "Blocked edit: failed to parse hook input JSON" >&2; exit 2; }
else
  echo "Blocked edit: neither jq nor node is available to parse hook input" >&2
  exit 2
fi

path=${path%$'\r'}
[ -z "$path" ] && exit 0

norm() {
  printf '%s' "$1" | tr '\\' '/' | LC_ALL=C tr 'A-Z' 'a-z' | sed -E 's#^/([a-z])/#\1:/#; s#/+#/#g; s#/\./#/#g; s#/\./#/#g; s#/$##'
}

npath=$(norm "$path")
proj=$(norm "${CLAUDE_PROJECT_DIR:-}")
if [ -n "$proj" ] && [ "${npath#"$proj"/}" != "$npath" ]; then
  rel=${npath#"$proj"/}
else
  rel=$npath
fi
while [[ "$rel" == ./* ]]; do rel=${rel#./}; done

case "$rel" in
  ..|../*|*/..|*/../*) reason="path traversal (..)" ;;
  .env.example) exit 0 ;;
  .env|.env.*|*/.env|*/.env.*) reason="secret env file" ;;
  *.keystore|*.jks|keystore.properties|*/keystore.properties) reason="Android signing key — corrupting it breaks updates for installed apps" ;;
  *.apk|*.aab) reason="build artifact" ;;
  dist/*|android/app/src/main/assets/public/*) reason="generated output — edit src/ and rebuild instead" ;;
  package-lock.json|*/package-lock.json) reason="lock file — change dependencies with npm install instead" ;;
  *) exit 0 ;;
esac

echo "Blocked edit to $rel: $reason" >&2
exit 2
