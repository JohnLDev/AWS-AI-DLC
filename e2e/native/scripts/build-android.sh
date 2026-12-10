#!/usr/bin/env bash
# Build de Release do app para o emulador Android, usado pelo Appium (NFR-TST-07). Requer JDK 17.
set -euo pipefail

E2E_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_DIR="$(cd "$E2E_DIR/../.." && pwd)"
APP_DIR="$ROOT_DIR/apps/mobile"
OUT_DIR="$E2E_DIR/build/android"

java_major="$(java -version 2>&1 | sed -nE 's/.*version "([0-9]+).*/\1/p' | head -1)"
if [ -z "$java_major" ] || [ "$java_major" -lt 17 ]; then
  echo "JDK 17 ou mais novo é necessário (encontrado: ${java_major:-nenhum}). Defina JAVA_HOME." >&2
  exit 1
fi

# E2E_BUILD libera HTTP só neste build (app.config.ts), para falar com a API local em 10.0.2.2.
export E2E_BUILD=1
export EXPO_PUBLIC_API_URL="${EXPO_PUBLIC_API_URL:-http://10.0.2.2:3000}"
export NODE_ENV=production

cd "$APP_DIR"
npx expo prebuild --platform android --no-install
(cd android && ./gradlew assembleRelease --no-daemon -PreactNativeArchitectures="${ANDROID_ABIS:-x86_64,arm64-v8a}")

mkdir -p "$OUT_DIR"
cp android/app/build/outputs/apk/release/app-release.apk "$OUT_DIR/app-release.apk"
echo "Android APK: $OUT_DIR/app-release.apk"
