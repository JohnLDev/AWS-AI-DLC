# Onboarding com KYC em app mobile (Luby, Projeto 3)

Abertura de conta de pessoa física com validação de identidade (Didit) em app iOS e Android. A visão do produto está em `vision.md`, o ambiente técnico em `tech-env.md` e toda a documentação do AI-DLC em `aidlc-docs/`.

## Estrutura

```
apps/mobile/        App Expo SDK 58 (React Native 0.88, Expo Router, dev client)
services/backend/   API e worker (Express, Kysely, pino, cockatiel). Mesma imagem, dois comandos.
packages/shared/    Validação de CPF e de idade, usada pelo app e pelo backend
.github/            Pipeline de PR, Dependabot e modelo de PR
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

## Ambientes e mocks

- `APP_ENV` aceita só `local` ou `workshop`. Qualquer outro valor, ou a ausência dele, impede o processo de iniciar com o log `CONFIG_STARTUP_REFUSED`.
- Os mocks ficam desligados por padrão e só podem ser ligados nesses dois ambientes:
  - `ADAPTER_KYC`, `ADAPTER_IDENTITY`, `ADAPTER_PUSH` (`mock` ou `real`)
  - `FLAG_KYC_MOCK`, `FLAG_PHONE_CODE_SIMULATED`
- Os adapters reais (Cognito, Didit, Expo) dependem da infraestrutura AWS, que está pendente no item U1b.

## Gestão de mudanças

- Toda mudança entra por pull request, usando o modelo com nota de rollback.
- Proteção da branch `main`, configurada no GitHub (Settings, Branches):
  - PR obrigatório, com pelo menos 1 aprovação de alguém diferente do autor
  - 2 aprovações para migrações, IAM, rede ou pipeline (verificado na revisão)
  - checks `quality` e `security` obrigatórios
  - sem push direto
- Migrações precisam ser compatíveis com a versão em execução (expand and contract).

## Operação

- Runbooks e processo de incidentes: `aidlc-docs/construction/u1-plataforma/nfr-design/operations-processes.md`.
- Para reprocessar eventos `FALHOU` do outbox (RB-06), use `npm run outbox:reprocess --workspace services/backend -- --operator <nome> <id>`. Esse script roda só pelo pipeline.
