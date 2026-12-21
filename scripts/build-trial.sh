#!/usr/bin/env bash
# 시험판 APK 만들기: 원래 앱 옆에 "한신대 앱 시험판"으로 따로 설치됨. 서명 비밀번호가 필요 없고, 백그라운드 동기화는 꺼져 있음.
# 사용법: bash scripts/build-trial.sh [임시 폴더]
# 저장소 파일을 바꾸지 않도록 임시 폴더에 복사해서 만든다. 서명 키와 .env 는 복사하지 않음.
set -euo pipefail
cd "$(dirname "$0")/.."
work=${1:-$(mktemp -d)}
modules=$(node -p "require('path').resolve(require.resolve('react/package.json'), '../..')")
mkdir -p "$work/src"
rsync -a --delete --exclude .git --exclude .claude --exclude node_modules --exclude dist --exclude 'android/**/build' \
  --exclude '*.keystore' --exclude '*.jks' --exclude '.env*' ./ "$work/src/"
ln -sfn "$modules" "$work/src/node_modules"
cd "$work/src"
[ -f android/local.properties ] || echo "sdk.dir=${ANDROID_HOME:-$HOME/Android/Sdk}" > android/local.properties
VITE_TRIAL=1 npm run build
npx cap sync android
(cd android && ./gradlew assembleTrial --console=plain -q)
ls -l android/app/build/outputs/apk/trial/*.apk
