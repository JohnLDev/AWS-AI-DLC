# Instruções de build
O repositório é um monorepo npm com 3 workspaces (`packages/shared`, `services/backend` e `apps/mobile`), mais o pacote de Appium em `e2e/native` (fora dos workspaces).
## Pré-requisitos
| Item | Versão |
|---|---|
| Node.js | 26.15.0 (`.nvmrc`). Com nvm: `source ~/.nvm/nvm.sh && nvm use` |
| npm | 11.x (vem com o Node 26) |
| Docker | Docker Desktop ou equivalente, para o PostgreSQL 18.7 e para a imagem do backend |
| iOS (app e Appium) | macOS, Xcode 26.4 ou superior, CocoaPods |
| Android (app e Appium) | JDK 17, Android SDK e um emulador (pendente nesta máquina, que tem JDK 8 e 11) |
| Memória e disco | 8 GB de RAM e cerca de 15 GB livres (o build do iOS ocupa a maior parte) |
## Variáveis de ambiente
- **Build:** nenhuma. Os testes e o build do backend não leem credenciais.
- **Execução local:** copie `.env.example` para `services/backend/.env` (nunca versione) e preencha `PHONE_CODE_PEPPER` e `RATE_LIMIT_PEPPER` com valores diferentes (`openssl rand -hex 32`). Mocks para o desenvolvimento: `ADAPTER_IDENTITY=mock`, `ADAPTER_KYC=mock`, `ADAPTER_PUSH=mock`, `FLAG_PHONE_CODE_SIMULATED=true`. As credenciais da Didit (`DIDIT_*`) só entram com `ADAPTER_KYC=real`.
- **App:** `EXPO_PUBLIC_API_URL` (endereço da API) e, para push real, `EXPO_PUBLIC_EAS_PROJECT_ID`. Nunca use o prefixo `EXPO_PUBLIC_` em segredos.
## Passos
### 1. Instalar as dependências
```bash
npm ci                      # instalação limpa a partir do package-lock.json
# No CI: npm ci --ignore-scripts
```
### 2. Subir o PostgreSQL local
```bash
docker compose up -d        # PostgreSQL 18.7 em 127.0.0.1:5432 (usuário kyc, banco kyc)
```
### 3. Compilar o backend e o pacote compartilhado
```bash
npm run build:shared
npm run build --workspace services/backend   # saída em services/backend/dist
```
### 4. Aplicar as migrações (001 a 004)
```bash
APP_ENV=local DATABASE_URL=postgres://kyc:kyc_local_only@localhost:5432/kyc node services/backend/dist/scripts/migrate.js
```
A resposta lista as migrações aplicadas (`applied`). Rodar de novo devolve `applied: []`.
### 5. Verificar a qualidade
```bash
npx prettier --check .
npm run lint
npm run typecheck            # compila o shared e faz o typecheck dos 3 workspaces
```
### 6. Build da imagem do backend (Docker)
```bash
docker build -f services/backend/Dockerfile -t kyc-backend:local .
```
A imagem final é distroless, sem shell e sem root. O pipeline `pr` faz o mesmo build e varre a imagem com o Trivy.
### 7. Build do app
```bash
cd apps/mobile
npx expo prebuild            # gera ios/ e android/ (não versionados)
npx expo run:ios             # ou: npx expo run:android
```
Para os testes de interface (Appium), use os scripts do pacote `e2e/native`, que geram o build de Release do simulador:
```bash
cd e2e/native
npm ci --no-workspaces
bash scripts/build-ios.sh     # iOS: .app de Release assinado ad hoc, em build/ios
bash scripts/build-android.sh # Android: APK de Release, em build/android (precisa do JDK 17)
```
O app precisa de novo build quando muda um módulo nativo: a U3 acrescentou `expo-notifications`, `expo-device` e `expo-camera`, e o SDK da Didit passou a usar a variante sem NFC.
### 8. Para instalar em um aparelho físico
O build em aparelho exige conta de desenvolvedor (um Personal Team serve), Modo Desenvolvedor no iPhone e o Team ID:
```bash
cd apps/mobile
EXPO_PUBLIC_API_URL=http://<ip-do-mac>:3000 npx expo prebuild --platform ios
xcodebuild -workspace ios/KYCOnboarding.xcworkspace -scheme KYCOnboarding -configuration Release \
  -destination "id=<UDID>" -allowProvisioningUpdates DEVELOPMENT_TEAM=<TEAM_ID> CODE_SIGN_STYLE=Automatic
```
A API local precisa escutar na rede com `ADAPTER_KYC=mock` e o worker de pé (`npm run dev:worker --workspace services/backend`).
## Verificar o sucesso
- `dist/src` e `dist/scripts` existem em `services/backend`, e `dist/scripts/kyc-smoke.js` está presente.
- `packages/shared/dist` existe.
- Resultado desta rodada: build do shared e do backend em cerca de 4 s, sem avisos. Typecheck, lint e prettier limpos.
## Problemas comuns
| Sintoma | Causa | Solução |
|---|---|---|
| `Missing script: "build"` na raiz | O `package.json` da raiz não tem `build` | Use `npm run build:shared` e `npm run build --workspace services/backend` |
| `npm run migrate` falha | Depende de `dist` e do `.env` | Compile antes, ou passe `APP_ENV` e `DATABASE_URL` direto (passo 4) |
| Erro de conexão com o banco | O Docker Compose não está de pé | `docker compose up -d` e espere o `healthy` |
| Build do iOS falha na assinatura | Sem Apple ID, Team ID ou aparelho pareado | Entre com o Apple ID no Xcode, ative o Modo Desenvolvedor e confie no computador |
| Build do Android falha | JDK diferente do 17 | Instale o JDK 17 e aponte `JAVA_HOME` |
| `docker build` falha ao ler o contexto | Falta o contexto do Docker Desktop | Defina `DOCKER_CONFIG` com `currentContext: desktop-linux` |
