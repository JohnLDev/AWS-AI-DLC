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
