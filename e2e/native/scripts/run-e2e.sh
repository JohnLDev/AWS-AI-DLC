#!/usr/bin/env bash
# Sobe a API local com mocks, garante o build do app e roda os cenários do Appium.
# Uso: bash scripts/run-e2e.sh ios|android
# Pré-requisitos: PostgreSQL em DATABASE_URL (docker compose up -d), simulador iOS ou emulador Android ligado.
# E2E_REBUILD=1 força um novo build do app.
set -euo pipefail

PLATFORM="${1:?uso: run-e2e.sh ios|android}"
E2E_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_DIR="$(cd "$E2E_DIR/../.." && pwd)"
ARTIFACTS_DIR="$E2E_DIR/artifacts"
mkdir -p "$ARTIFACTS_DIR"

case "$PLATFORM" in
  ios) APP_PATH="$E2E_DIR/build/ios/Build/Products/Release-iphonesimulator/KYCOnboarding.app" ;;
  android) APP_PATH="$E2E_DIR/build/android/app-release.apk" ;;
  *) echo "plataforma inválida: $PLATFORM" >&2; exit 2 ;;
esac

# Ambiente da API de teste: só local, mocks explícitos e limites altos (todos os testes vêm do mesmo IP).
# Os peppers são gerados a cada execução; nada de segredo fica no repositório.
export APP_ENV=local
export SERVICE_NAME=api
export PORT="${E2E_API_PORT:-3000}"
export LOG_LEVEL=warn
export DATABASE_URL="${DATABASE_URL:-postgres://kyc:kyc_local_only@localhost:5432/kyc}"
export ADAPTER_IDENTITY=mock
# U3: sem a Didit nem o Expo Push. O último dígito do CPF decide o resultado (R-MCK-01), com atrasos curtos.
export ADAPTER_KYC=mock
export ADAPTER_PUSH=mock
export KYC_POLL_INTERVAL_SECONDS=3
export KYC_POLL_MIN_AGE_SECONDS=1
export KYC_MOCK_REVIEW_DELAY_SECONDS=5
export KYC_MOCK_RESOLVER_INTERVAL_SECONDS=2
export KYC_RETRY_WAIT_SECONDS=20
export RATE_LIMIT_KYC_SESSION_PER_ACCOUNT_HOUR=1000
# U4: limites por IP do login altos (todos os testes vêm do mesmo IP) e piso de tempo curto. O bloqueio por CPF vale normal.
export RATE_LIMIT_LOGIN_PER_IP_MINUTE=10000
export RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR=10000
export RATE_LIMIT_REFRESH_PER_IP_MINUTE=10000
export LOGIN_FAILURE_MIN_MS=100
export RATE_LIMIT_KYC_RETRY_PER_ACCOUNT_HOUR=1000
export FLAG_PHONE_CODE_SIMULATED=true
export PWNED_CHECK_ENABLED=false
export PHONE_CODE_PEPPER="$(openssl rand -hex 32)"
export RATE_LIMIT_PEPPER="$(openssl rand -hex 32)"
export RATE_LIMIT_DRAFT_CREATE_PER_IP_HOUR=10000
export RATE_LIMIT_CPF_DISTINCT_PER_IP_HOUR=10000
export RATE_LIMIT_ACCOUNT_CREATE_PER_IP_HOUR=10000
export RATE_LIMIT_PASSWORD_CHECK_PER_DRAFT_HOUR=10000
export E2E_API_URL="http://127.0.0.1:$PORT"

cd "$ROOT_DIR"
npm run build:shared >/dev/null
npm run build --workspace services/backend >/dev/null
node services/backend/dist/scripts/migrate.js

node services/backend/dist/src/entrypoints/api.js >"$ARTIFACTS_DIR/api.log" 2>&1 &
API_PID=$!
# O worker aplica o resultado do mock (consulta periódica e revisão), então também precisa estar de pé.
SERVICE_NAME=worker node services/backend/dist/src/entrypoints/worker.js >"$ARTIFACTS_DIR/worker.log" 2>&1 &
WORKER_PID=$!
trap 'kill "$API_PID" "$WORKER_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  if curl -fsS "$E2E_API_URL/health" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$API_PID" 2>/dev/null; then cat "$ARTIFACTS_DIR/api.log" >&2; exit 1; fi
  sleep 1
done
curl -fsS "$E2E_API_URL/health" >/dev/null

if [ "${E2E_REBUILD:-0}" = "1" ] || [ ! -e "$APP_PATH" ]; then
  bash "$E2E_DIR/scripts/build-$PLATFORM.sh"
fi

# Remove o app instalado antes: com noReset, o Appium usaria um build antigo que já estivesse no aparelho.
if [ "$PLATFORM" = "ios" ]; then
  xcrun simctl uninstall "${IOS_UDID:-booted}" br.com.luby.kyc 2>/dev/null || true
else
  adb ${ANDROID_UDID:+-s "$ANDROID_UDID"} uninstall br.com.luby.kyc >/dev/null 2>&1 || true
fi

cd "$E2E_DIR"
status=0
# Para rodar só alguns cenários, use E2E_GREP (ver wdio.shared.conf.ts).
npx wdio run "wdio.$PLATFORM.conf.ts" || status=$?
# O log da API só fica guardado em falha, como os demais artefatos.
if [ "$status" -eq 0 ]; then rm -f "$ARTIFACTS_DIR/api.log" "$ARTIFACTS_DIR/worker.log"; fi
exit "$status"
