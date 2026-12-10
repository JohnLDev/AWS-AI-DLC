#!/usr/bin/env bash
# Build de Release do app para o simulador iOS, usado pelo Appium (NFR-TST-07).
# Assinatura ad hoc (CODE_SIGN_IDENTITY="-"): sem ela, o Keychain falha com -34018 (code-summary da U1).
set -euo pipefail

E2E_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_DIR="$(cd "$E2E_DIR/../.." && pwd)"
APP_DIR="$ROOT_DIR/apps/mobile"
OUT_DIR="$E2E_DIR/build/ios"

export E2E_BUILD=1
export EXPO_PUBLIC_API_URL="${EXPO_PUBLIC_API_URL:-http://localhost:3000}"
export RCT_NO_LAUNCH_PACKAGER=1

cd "$APP_DIR"
npx expo prebuild --platform ios --no-install
(cd ios && pod install)

xcodebuild \
  -workspace ios/KYCOnboarding.xcworkspace \
  -scheme KYCOnboarding \
  -configuration Release \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$OUT_DIR" \
  CODE_SIGN_IDENTITY="-" \
  COMPILER_INDEX_STORE_ENABLE=NO \
  -quiet

APP_PATH="$OUT_DIR/Build/Products/Release-iphonesimulator/KYCOnboarding.app"
test -d "$APP_PATH" || { echo "build sem o .app esperado: $APP_PATH" >&2; exit 1; }
echo "iOS app: $APP_PATH"
