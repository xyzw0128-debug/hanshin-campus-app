#!/usr/bin/env bash
# site/ 내용만 gh-pages 브랜치로 올린다 (지금 브랜치·스테이징은 그대로). 사용법: bash promo/deploy.sh "메시지"
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
touch site/.nojekyll
export GIT_INDEX_FILE="$(git rev-parse --absolute-git-dir)/index.pages"
trap 'rm -f "$GIT_INDEX_FILE"' EXIT
rm -f "$GIT_INDEX_FILE"
git --work-tree=site add -A -f .
tree=$(git write-tree)
parent=$(git ls-remote origin refs/heads/gh-pages | cut -f1)
if [ -n "$parent" ]; then git fetch -q origin gh-pages; fi
commit=$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "${1:-docs: 소개 페이지 갱신}")
git ls-tree -r --name-only "$commit"
git push origin "$commit:refs/heads/gh-pages"
