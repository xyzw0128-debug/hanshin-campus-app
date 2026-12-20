#!/usr/bin/env bash
# PostToolUse: type-check the web app after a .ts/.tsx edit and feed errors back to Claude.
if command -v jq >/dev/null 2>&1; then
  path=$(jq -r '.tool_input.file_path // empty' 2>/dev/null) || exit 0
elif command -v node >/dev/null 2>&1; then
  path=$(node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const p = d && d.tool_input && d.tool_input.file_path;
    if (typeof p === "string") process.stdout.write(p);
  ' 2>/dev/null) || exit 0
else
  exit 0
fi

path=${path%$'\r'}
[ -z "$path" ] && exit 0
lower=$(printf '%s' "$path" | tr '\\' '/' | LC_ALL=C tr 'A-Z' 'a-z')
case "$lower" in
  *.ts|*.tsx) ;;
  *) exit 0 ;;
esac

if [ -n "${CLAUDE_PROJECT_DIR:-}" ]; then
  cd "$CLAUDE_PROJECT_DIR" || exit 0
fi
out=$(npx --no-install tsc --noEmit -p . 2>&1)
if [ $? -ne 0 ]; then
  npath=$(printf '%s' "$path" | tr '\\' '/')
  nproj=$(printf '%s' "${CLAUDE_PROJECT_DIR:-}" | tr '\\' '/')
  echo "tsc --noEmit failed after editing ${npath#"$nproj"/}:" >&2
  echo "$out" | head -40 >&2
  exit 2
fi
exit 0
