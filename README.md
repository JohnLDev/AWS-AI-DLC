# Onboarding com KYC em app mobile (Luby, Projeto 3)

Abertura de conta de pessoa física com validação de identidade (Didit) em app iOS e Android. A visão do produto está em `vision.md`, o ambiente técnico em `tech-env.md` e toda a documentação do AI-DLC em `aidlc-docs/`.

## Estrutura

```
apps/mobile/        App Expo SDK 58 (React Native 0.88, Expo Router, dev client)
services/backend/   API e worker (Express, Kysely, pino, cockatiel). Mesma imagem, dois comandos.
packages/shared/    Validação (CPF, idade, celular, senha), máscaras e schemas, usados pelo app e pelo backend
e2e/native/         Automação de interface do app nativo com Appium (fora dos workspaces)
.github/            Pipelines de PR e de e2e nativo, Dependabot e modelo de PR
docker-compose.yml  PostgreSQL local
```

## Pré-requisitos

- Node.js 26 (`nvm use`, a versão está em `.nvmrc`)
- Docker Desktop, para o PostgreSQL local e os testes de integração
- Para o app em aparelho ou simulador: Xcode 26.4 ou superior (iOS) e JDK 17 (Android), ou o EAS Build. O SDK da Didit não roda no Expo Go.

## Rodar localmente

```sh
npm install
docker compose up -d
cp .env.example services/backend/.env        # nunca versione o .env
# preencha PHONE_CODE_PEPPER e RATE_LIMIT_PEPPER com valores diferentes: openssl rand -hex 32
npm run build --workspace packages/shared
npm run build --workspace services/backend
npm run migrate --workspace services/backend
npm run dev:api --workspace services/backend  # http://localhost:3000/health
npm run dev:worker --workspace services/backend
```

App:

```sh
cd apps/mobile
npx expo prebuild        # gera ios/ e android/ (não versionados)
npx expo run:ios         # ou: npx expo run:android
```

## Testes

| Comando                                                       | O que roda                                                                                    |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `npm test`                                                    | Testes unitários e de propriedades (fast-check) dos 3 workspaces, com cobertura mínima de 80% |
| `npm run test:integration`                                    | Integração do backend com o PostgreSQL do Docker Compose                                      |
| `npm run lint`, `npm run typecheck`, `npx prettier --check .` | Qualidade                                                                                     |

Cada execução dos testes de propriedades imprime a seed (`[fast-check] seed=...`). Para reproduzir uma falha, use `FC_SEED=<seed> npm test`.

### Cadastro pela API

Com a API rodando com os mocks do `.env.example`, o código do celular é sempre `000000` e o cadastro pode ser feito por `curl`: `POST /v1/registration-drafts`, depois as etapas em `/v1/registration-drafts/current/*` com o cabeçalho `X-Registration-Token`, e por fim `POST /v1/accounts`. Os contratos estão em `aidlc-docs/construction/u2-cadastro/functional-design/business-logic-model.md`.

### Automação de interface nativa (Appium)

Os cenários do cadastro rodam no app nativo de Release, pelo XCUITest no iOS e pelo UiAutomator2 no Android (NFR-TST-07). A prova de vida, que precisa de câmera real, continua no teste manual em aparelho.

Pré-requisitos:

- PostgreSQL local (`docker compose up -d`)
- iOS: Xcode 26.4 ou superior e um simulador ligado (`xcrun simctl boot "iPhone 15"`)
- Android: JDK 17, Android SDK e um emulador ligado (a imagem `android-33` serve)

```sh
cd e2e/native
npm ci --no-workspaces      # Appium 4.1.0 e os drivers ficam neste pacote, nada global
npm run e2e:ios             # ou: npm run e2e:android
```

O `e2e:<plataforma>` gera os peppers, sobe a API local com mocks e limites altos, faz o build de Release do app se ele ainda não existir (`E2E_REBUILD=1` força um novo) e roda os cenários. Em falha, a captura de tela, o `page source` e os logs do Appium e da API ficam em `e2e/native/artifacts/`. Variáveis úteis: `IOS_UDID`, `IOS_DEVICE_NAME`, `ANDROID_UDID`.

No GitHub, o workflow `e2e-native` roda o Android em todo PR e o iOS em push na `main` ou por acionamento manual.

### KYC e notificação (U3)

- **Mock (sem Didit nem Expo):** `ADAPTER_KYC=mock` e `ADAPTER_PUSH=mock`. O último dígito do CPF decide: 0 a 4 aprova, 5 a 7 nega, 8 e 9 passam por análise (8 aprova e 9 nega depois de `KYC_MOCK_REVIEW_DELAY_SECONDS`). O resultado chega pelo worker (`npm run dev:worker`), por isso a API e o worker precisam estar de pé. `KYC_RETRY_WAIT_SECONDS` (só `local` e `workshop`) encurta o prazo de 3 meses da nova tentativa.
- **Didit real (sandbox):** `ADAPTER_KYC=real` exige `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET` (32 caracteres ou mais) e `DIDIT_WORKFLOW_ID` no `services/backend/.env` (nunca no repositório nem em variável `EXPO_PUBLIC_`). Sem túnel, o resultado chega pela consulta periódica; o webhook é coberto pelos testes automatizados.
- **Teste de fumaça da Didit:** `npm run kyc:smoke --workspace services/backend` cria uma sessão no sandbox e imprime só o status. Gasta crédito da conta Didit, então rode só quando decidir.
- **Push real:** precisa do `projectId` do Expo (`EXPO_PUBLIC_EAS_PROJECT_ID`, não é segredo), da chave APNs (iOS) e do Firebase FCM v1 (Android) no projeto do Expo. Sem isso o app segue sem push. O simulador não recebe push remoto.
- **App:** a U3 acrescenta `expo-notifications`, `expo-device` e `expo-camera`, que são módulos nativos: refaça o build (`npx expo prebuild` e `npx expo run:ios`, ou `E2E_REBUILD=1`). O NFC fica desligado (`iosVariant` e `androidVariant` = `core`).
- **Webhook:** `POST /v1/webhooks/didit`, corpo bruto de até 1 MB, assinatura `X-Signature-V2` (HMAC-SHA256 do JSON canônico) e `X-Timestamp` dentro de 300 s. Na AWS, a regra `SizeRestrictions_BODY` do WAF precisa de exceção para essa rota (U1b).

### Acesso (U4)

- **Login:** `POST /v1/auth/sessions` com `{ cpf, password }` devolve só os tokens (access de 15 min e refresh de 7 dias). O destino vem de `GET /v1/accounts/me` (`nextStep`). A renovação é `POST /v1/auth/sessions/refresh`, o logout é `DELETE /v1/auth/sessions/current` (JWT e `{ refreshToken }`) e a tela inicial é `GET /v1/home` (só conta aprovada).
- **Bloqueio por CPF:** 3 senhas erradas seguidas bloqueiam o login (15 min, 30 min, 1 h, 2 h, 4 h, 8 h, 16 h e 24 h, que é o teto). O nível volta a zero depois de um login correto ou de 24 h sem erro. O estado fica em `login_lockouts`, só com o HMAC do CPF. A tentativa é contada antes de ir ao provedor, então tentativas paralelas nunca passam de 3 chamadas.
- **Sem enumeração de CPF:** CPF com e sem conta recebem a mesma resposta (`401 INVALID_CREDENTIALS`) e o mesmo bloqueio. Respostas de credencial inválida só saem depois de `LOGIN_FAILURE_MIN_MS` (600 ms).
- **Refresh token:** rotaciona a cada uso. O reuso depois de 12 s revoga toda a sessão de login (tabela `refresh_token_families`, só com hash). O access token continua válido por até 15 minutos depois do logout (risco aceito).
- **Cognito (U1b):** o app client precisa de rotação de refresh token com tolerância de 10 s, `PreventUserExistenceErrors` e `ALLOW_ADMIN_USER_PASSWORD_AUTH` como único fluxo. Confirmar no Build and Test que `GetTokensFromRefreshToken` funciona com `ALLOW_REFRESH_TOKEN_AUTH` desligado.
- **Local:** com `ADAPTER_IDENTITY=mock`, a rotação, a tolerância e o reuso rodam em memória (os tokens somem ao reiniciar a API).

## Ambientes e mocks

- `APP_ENV` aceita só `local` ou `workshop`. Qualquer outro valor, ou a ausência dele, impede o processo de iniciar com o log `CONFIG_STARTUP_REFUSED`.
- Os mocks ficam desligados por padrão e só podem ser ligados nesses dois ambientes:
  - `ADAPTER_KYC`, `ADAPTER_IDENTITY`, `ADAPTER_PUSH` (`mock` ou `real`)
  - `FLAG_KYC_MOCK`, `FLAG_PHONE_CODE_SIMULATED`
- A API não inicia sem `PHONE_CODE_PEPPER` e `RATE_LIMIT_PEPPER`, e também não inicia sem `FLAG_PHONE_CODE_SIMULATED=true`, porque o envio real de SMS não existe no workshop.
- Os adapters reais (Cognito, Didit, Expo) dependem da infraestrutura AWS, que está pendente no item U1b.

## Gestão de mudanças

- Toda mudança entra por pull request, usando o modelo com nota de rollback.
- Proteção da branch `main`, configurada no GitHub (Settings, Branches):
  - PR obrigatório, com pelo menos 1 aprovação de alguém diferente do autor
  - 2 aprovações para migrações, IAM, rede ou pipeline (verificado na revisão)
  - checks `quality`, `security` e `android` (workflow `e2e-native`) obrigatórios
  - sem push direto
- Migrações precisam ser compatíveis com a versão em execução (expand and contract).

## Operação

- Runbooks e processo de incidentes: `aidlc-docs/construction/u1-plataforma/nfr-design/operations-processes.md`.
- Para reprocessar eventos `FALHOU` do outbox (RB-06), use `npm run outbox:reprocess --workspace services/backend -- --operator <nome> <id>`. Esse script roda só pelo pipeline.
