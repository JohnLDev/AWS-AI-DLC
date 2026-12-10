# Code Generation Plan: U3 KYC e notificação

Este plano é a **fonte única da verdade** para a geração de código da U3.

## Contexto da unidade

- **Workspace root:** `/Users/john/Documents/john/AWS-AI-DLC`. O monorepo da U1 e da U2 já existe, e os arquivos deles são **modificados no lugar** quando necessário (nunca `_new` ou `_modified`).
- **Histórias:** KYC-01 a KYC-08, NOT-01 e NOT-02.
- **Design de referência:** `aidlc-docs/construction/u3-kyc/` (functional-design, nfr-requirements, nfr-design, infrastructure-design).
- **Dependências da U1 e da U2 usadas:**
  - config com trava de mock, http (erros, rotas fechadas, validação, `createHttpApp`), db (Kysely, migrações), jobs (travas), outbox e `OutboxDispatcher`, resilience (`cockatiel`), observability e métricas EMF
  - limitador de taxa (`RateLimiter`), IP do cliente, autenticador `jwt`, `AccountRepository`, histórico de status e relógio injetável (`Clock`)
  - app: `ApiProvider`, `api client`, `SessionProvider`, `OnboardingProvider` e o Appium da U2
- **Entrega para a U4:** `GET /v1/accounts/me` com `nextStep` (a U4 navega por ele depois do login), `DELETE /v1/push-tokens/current` (a U4 chama no logout) e a tela `home`.
- **Tabelas da U3** (migração `003_kyc`): `kyc_sessions`, `kyc_processed_events` e `push_tokens`. Nenhuma coluna nova em `accounts` ou no histórico.
- **Ambiente de execução:**
  - local, com PostgreSQL do Docker Compose, `ADAPTER_KYC=mock` e `ADAPTER_PUSH=mock`
  - a Didit real é exercitada pela consulta periódica e pelo script de fumaça (esclarecimento 2, A). O webhook real só existe com a U1b.
  - o push real depende do projeto do Expo, de APNs e de FCM (fora do código)
- **Credenciais:** o usuário já preencheu `services/backend/.env` com as variáveis da Didit. **Eu não abro esse arquivo.** O script `kyc:smoke` lê o `.env` pelo processo Node na máquina do usuário e só roda **depois de uma autorização explícita** (passo 20).
- **Decisões de código que o plano fixa:**
  - o `NextStep` do domínio da conta (U2: `START_KYC` e `SIGN_IN`) passa a vir de `packages/shared` com os valores da U3. O resultado da criação de conta da U2 continua usando só `START_KYC` e `SIGN_IN`, por um tipo próprio.
  - o JSON canônico e a soma de meses são funções próprias no backend, com testes de propriedades (U3-NFR-MAN-02).

## Estrutura nova ou alterada

```
packages/shared/src/account.ts                      (AccountStatus, NextStep, AccountView)             + testes
services/backend/src/
  migrations/003_kyc.ts, migrations/index.ts        (alterado), modules/database.ts (alterado)
  platform/config/{schema.ts,index.ts}              (alterado: DIDIT_*, KYC_*, EXPO_*, limites)
  platform/observability/logger.ts                  (alterado: campos ocultos)
  platform/http/app.ts                              (alterado: rawBodyRoutes)
  modules/account/domain/{status-machine.ts,next-step.ts,retry-deadline.ts}
  modules/account/application/{account-service.ts,decision-service.ts,ports.ts(alterado)}
  modules/account/adapters/persistence/pg-account.ts (alterado) ; adapters/http/routes.ts
  modules/kyc/domain/{session.ts,provider-outcome.ts,mock-policy.ts,canonical-json.ts,webhook-verifier.ts}
  modules/kyc/application/{kyc-service.ts,ports.ts}
  modules/kyc/adapters/{external/{didit-provider.ts,mock-provider.ts},persistence/pg-kyc.ts,http/routes.ts}
  modules/kyc/jobs/{kyc-reconciliation.ts,mock-review-resolver.ts,kyc-event-cleanup.ts}
  modules/notification/{domain/push.ts,application/{notification-service.ts,ports.ts},adapters/{external/{expo-push-sender.ts,mock-push-sender.ts},persistence/pg-push-tokens.ts,http/routes.ts}}
  platform/observability/log-sampler.ts
  composition/{api.ts,worker.ts}                    (alterados) ; entrypoints/worker.ts (alterado: consumidor)
  scripts/kyc-smoke.ts                              ; package.json (script kyc:smoke)
services/backend/tests/{unit,property,integration}/u3-*.test.ts ; tests/support/{memory.ts (alterado),fake-servers.ts}
apps/mobile/
  app.json / app.config.ts                          (alterados: plugins e projectId)
  app/{index.tsx (alterado),home.tsx} ; app/kyc/{_layout,start,waiting,in-review,declined}.tsx
  src/features/kyc/{api.ts,useAccount.ts,routes.ts,didit-adapter.ts,push.ts,screens/*,messages.ts}
  __tests__/kyc/*.test.tsx ; test-utils/{fakeKycApi.ts,fakeDiditAdapter.ts} (alterado renderApp)
e2e/native/{specs/kyc.e2e.ts,helpers/*(alterado),scripts/run-e2e.sh(alterado)}
.env.example, README.md                             (alterados)
aidlc-docs/construction/u3-kyc/code/code-summary.md
```

## Etapas

### Parte A: base compartilhada e configuração
- [x] **Step 1:** criar `packages/shared/src/account.ts` com `ACCOUNT_STATUSES`, `NextStep` (os 7 valores do Functional Design) e `AccountView`, exportar no `index.ts`, e usar nos tipos do backend e do app. Testes de exemplo.
- [x] **Step 2:** acrescentar ao schema e ao `loadConfig` as variáveis da U3 (`DIDIT_*`, `KYC_*`, `EXPO_ACCESS_TOKEN` e os limites de taxa, incluindo `RATE_LIMIT_ACCOUNT_READ_PER_ACCOUNT_MINUTE`), a seção `kyc` e `notification` do `AppConfig` e as regras R-CFG: modo real exige as três credenciais da Didit (segredo do webhook com 32 caracteres ou mais), `DIDIT_BASE_URL` só `https` e, fora de `local` e `workshop`, só `verification.didit.me`, e `KYC_RETRY_WAIT_SECONDS` só em `local` e `workshop`. Testes de configuração.
- [x] **Step 3:** acrescentar à lista de campos ocultos do logger `x-api-key`, `x-signature`, `x-signature-v2` (e as variantes `-previous`), `session_token`, `sessionToken`, `DIDIT_API_KEY` e `DIDIT_WEBHOOK_SECRET`, com o mascaramento do token do Expo e do `provider_session_id`. Atualizar o `.env.example` só com os **nomes**, vazios (U3-NFR-SEG-03).
- [x] **Step 4:** criar `rawBodyRoutes` em `createHttpApp`: `express.raw` com limite próprio montado antes do `express.json` só nos caminhos listados. Testes: o handler recebe `Buffer`, o limite de 1 MB vale só na rota, as outras continuam em 100 KB, e a rota listada precisa existir.
- [x] **Step 5:** escrever a migração `003_kyc` (tabelas, restrições `CHECK` dos status e dos provedores, e os índices da seção 12 do NFR Design, incluindo o índice único parcial de sessão ativa), registrá-la em `migrations/index.ts` e acrescentar os tipos das tabelas ao `Database`.

### Parte B: domínio (lógica pura)
- [x] **Step 6:** escrever o domínio da conta:
  - `status-machine.ts`: tabela de transições e `evaluateTransition` (R-STS-01 a 03)
  - `next-step.ts`: `deriveNextStep` total (R-ACC-02 e 03)
  - `retry-deadline.ts`: soma de meses de calendário em UTC com clamp do último dia (R-RTY-02) e a escolha entre meses e segundos
- [x] **Step 7:** escrever o domínio do `kyc`:
  - `session.ts`: estados da sessão e transições
  - `provider-outcome.ts`: tradução dos status da Didit (texto exato) para `ProviderOutcome` (R-WHK-06)
  - `mock-policy.ts`: o mapa do último dígito do CPF (R-MCK-01)
  - `canonical-json.ts` e `webhook-verifier.ts`: função pura com `X-Timestamp`, assinaturas V2 e bruta e as `-Previous`, comparação em tempo constante sem saída antecipada (R-WHK-03 e 04)
  - geradores dos `event_id` sintéticos (`poll:` e `mock:`)
- [x] **Step 8:** escrever o domínio da `notification`: formato do token do Expo (R-PSH-01), a mensagem fixa (R-PSH-06) e `shouldNotify(from, to)` (R-PSH-05).

### Parte C: portas e adapters
- [x] **Step 9:** definir as portas (`KycProvider`, `PushSender`, repositórios do KYC, do token de push e as extensões do `AccountRepository` com `lockById`, histórico e contador) e o tipo `AccountCreationNextStep` da U2, sem mudar o comportamento dela.
- [x] **Step 10:** escrever os repositórios Kysely: sessões (`FOR UPDATE`, `SKIP LOCKED`, substituição), eventos processados (inserção que detecta duplicidade, limpeza), tokens de push (troca de conta na mesma transação) e as consultas da conta e do histórico (última negação).
- [x] **Step 11:** escrever o `DiditKycProvider` (`fetch` e `cockatiel`: timeouts, repetição só na leitura, breaker, classes de falha indisponível, credencial e inesperada, `Retry-After`) e o `MockKycProvider`.
- [x] **Step 12:** escrever o `ExpoPushSender` (timeout, breaker, ticket, `DeviceNotRegistered`) e o `MockPushSender`.
- [x] **Step 13:** escrever o amostrador de logs (1 linha por motivo a cada 10 s por origem) e as métricas EMF do KYC (operação e negócio, sem dado pessoal).

### Parte D: casos de uso e API
- [x] **Step 14:** escrever o `KycDecisionService` (F-U3-5): troca pelo mock, evento processado, bloqueios (conta e depois sessão), transição, histórico, sessão, outbox e métricas, tudo numa transação.
- [x] **Step 15:** escrever o `KycService`: `startSession` (R-SES-01 a 06), `markSdkFinished` (R-SES-07) e `handleWebhook` (R-WHK-01 a 10, com a sessão encerrada da R-SES-09).
- [x] **Step 16:** escrever o `AccountService`: `getMyAccount` (R-ACC) e `requestKycRetry` (R-RTY), com bloqueio da conta.
- [x] **Step 17:** escrever o `NotificationService`: registro e remoção do token (R-PSH-01 a 04) e o consumidor de `AccountStatusChanged` (R-PSH-05 a 08).
- [x] **Step 18:** escrever as 7 rotas HTTP com schemas estritos, conferência do `accountId` do corpo (`403`), limites de taxa por conta e por origem, e a rota pública do webhook com o motivo documentado e `rawBodyRoutes`.
- [x] **Step 19:** escrever as rotinas do worker (`KycReconciliationJob` 2004, `MockReviewResolverJob` 2005 só com mock, `KycEventCleanupJob` 2006) e a composição: `composeApi` e `composeWorkerJobs` ganham os módulos novos, e o `entrypoints/worker.ts` registra o consumidor `AccountStatusChanged`. A API passa a informar `rawBodyRoutes` ao `createHttpApp`.
- [x] **Step 20:** escrever `scripts/kyc-smoke.ts` e o script `npm run kyc:smoke`: cria uma sessão no sandbox, lê a decisão e imprime só o status, sem chave, token nem `session_id` completo. **Não rodar sem autorização do usuário.**

### Parte E: testes do backend
- [x] **Step 21:** escrever os testes unitários e de contrato:
  - máquina de estados, `nextStep` e soma de meses, com os exemplos da fronteira (31/01, 29/02, virada de ano)
  - verificador do webhook com vetores gerados pelo algoritmo documentado (JSON canônico e bytes brutos, cabeçalho e `-Previous`, tempo, assinatura errada e corpo inválido)
  - `DiditKycProvider` e `ExpoPushSender` contra servidores `node:http` falsos (sucesso, `5xx`, timeout, `401`, `429` com `Retry-After`)
  - o mapa do mock, a tradução dos status da Didit e a mensagem do push
- [x] **Step 22:** escrever os testes de casos de uso com repositórios em memória (estendendo `tests/support/memory.ts`): cada cenário Gherkin das histórias KYC e NOT, incluindo os negativos e os de abuso (IDOR, sessão de outra conta, conta aprovada, assinatura inválida, repetição, sessão desconhecida, `VENDOR_MISMATCH`, transição proibida, nova tentativa antes do prazo e no limite). Testes das rotas HTTP, das rotinas e do consumidor do push.
- [x] **Step 23:** escrever os testes de propriedades (fast-check, seed registrada):
  - máquina de estados contra um modelo, e o histórico reproduz o status atual (PBT-06)
  - idempotência: o mesmo evento duas vezes, e webhook mais consulta (PBT-04)
  - mapa do mock: todo dígito leva a um resultado (PBT-05)
  - contador de tentativas nunca passa de 3 e nenhuma tentativa antes do prazo (PBT-03)
  - soma de meses (PBT-05)
  - assinatura: ida e volta, ordem das chaves e sensibilidade a qualquer alteração (PBT-02)
  - `nextStep` total
- [x] **Step 24:** escrever os testes de integração com PostgreSQL:
  - migração `003` e os índices
  - webhook completo pelo HTTP com assinatura gerada, nos três resultados
  - sessão ativa única sob concorrência
  - webhook e consulta simultâneos (uma transição)
  - nova tentativa concorrente
  - consumidor do push com o outbox
  - troca do token entre contas
  - limpeza de eventos

### Parte F: app
- [x] **Step 25:** instalar `expo-notifications`, `expo-device` e `expo-camera` com `npx expo install` (versões do SDK 58), acrescentar os plugins ao `app.json` (NFC desligado no plugin da Didit) e o `projectId` do Expo, lido de variável pública não secreta no `app.config.ts`.
- [x] **Step 26:** escrever `features/kyc`: cliente da API, `useAccount` (TanStack Query com polling e primeiro plano), `routeForNextStep`, `didit-adapter`, `push` e as mensagens pt-br por `code`.
- [x] **Step 27:** escrever as telas `kyc/start`, `waiting`, `in-review`, `declined` e `home`, o redirecionamento da rota inicial pelo `nextStep` e a troca da tela provisória da U2. Acessibilidade, `testID` e área segura.
- [x] **Step 28:** escrever os testes do app: cada tela e cada `nextStep`, o fluxo de início com o adapter falso (concluído, cancelado, câmera negada e erro), o polling e o tempo limite, a nova tentativa, o registro do push e a regressão dos testes da U2 que terminavam na tela provisória.

### Parte G: Appium
- [x] **Step 29:** escrever os cenários de KYC em `e2e/native/specs/kyc.e2e.ts` com `ADAPTER_KYC=mock`, `ADAPTER_PUSH=mock`, atrasos curtos e `KYC_RETRY_WAIT_SECONDS` pequeno: CPF 0 a 4 chega à `home`, 5 a 7 à tela de negada e depois à nova tentativa, 8 e 9 passam por "em análise" e depois ao resultado, e a sessão volta à tela de início ao reabrir o app. Ajustar o `run-e2e.sh` e os helpers (CPF com o último dígito escolhido). Novo build do app para o iOS, porque há módulos nativos novos.

### Parte H: documentação e validação
- [x] **Step 30:** atualizar o `.env.example` e o `README.md` (variáveis, mock, script de fumaça, push e pré-requisitos) e escrever o resumo em `aidlc-docs/construction/u3-kyc/code/code-summary.md`.
- [x] **Step 31:** validar (feito: prettier, lint, typecheck, testes dos 3 workspaces com cobertura e integração; não feito por decisão do usuário: Appium iOS no simulador, build no iPhone e Docker local, que o pipeline cobre; `kyc:smoke` aguarda autorização; Android pendente do JDK 17):
  - instalação limpa, prettier, lint e typecheck
  - testes dos 3 workspaces com 80% de cobertura e a integração
  - build da imagem Docker e fluxo por `curl` com `ADAPTER_KYC=mock` (cadastro até a conta aprovada), conferindo que o log não tem CPF, senha, token nem segredo
  - build do app iOS e Appium dos cenários de KYC no simulador
  - `npm run kyc:smoke`, **somente com autorização**
  - pipeline verde no GitHub
  - Android: continua pendente do JDK 17 (como na U2)

## Mapeamento das histórias

| História | Passos |
|---|---|
| KYC-01 | 2, 5, 7, 9, 10, 11, 15, 18, 20, 22, 27 |
| KYC-02 | 15, 18, 25, 26, 27, 28 |
| KYC-03 | 3, 4, 7, 11, 14, 15, 18, 21, 22, 23, 24 |
| KYC-04 | 7, 10, 11, 19, 21, 22, 23, 24 |
| KYC-05 | 1, 6, 16, 18, 26, 27, 28 |
| KYC-06 | 7, 14, 19, 22, 29 |
| KYC-07 | 5, 6, 14, 22, 23, 24 |
| KYC-08 | 6, 16, 18, 22, 23, 27, 29 |
| NOT-01 | 8, 10, 17, 18, 25, 26, 28 |
| NOT-02 | 8, 12, 17, 19, 22, 24 |

## Pontos de atenção

- **Contrato da Didit não confirmado:** o corpo da criação da sessão e a resposta da leitura da decisão são conferidos com o script de fumaça (passo 20) e, na falta, só o `DiditKycProvider` muda.
- **Assinatura de `startVerification`:** conferida nos tipos do pacote no passo 26.
- **App:** o dev client precisa de novo build (passos 25 e 29). O build de Release do iOS demora alguns minutos.
- **Android:** o build e o Appium no emulador continuam sem validação local (JDK 17 ausente). O workflow `e2e-native` os roda na CI, e a falha do primeiro run do Android da U2 não foi analisada.
- **Estimativa:** 31 passos. A U3 é maior que a U2 no backend (três módulos e o webhook) e menor no app.
