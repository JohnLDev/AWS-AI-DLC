# Code Generation Plan: U4 Acesso
Este plano é a **fonte única da verdade** para a geração de código da U4.
## Contexto da unidade
- **Workspace root:** `/Users/john/Documents/john/AWS-AI-DLC`. O monorepo já existe, e os arquivos da U1, da U2 e da U3 são **modificados no lugar** quando necessário (nunca `_new` ou `_modified`). Documentação só em `aidlc-docs/`.
- **Histórias:** AUT-01 a AUT-06.
- **Design de referência:** `aidlc-docs/construction/u4-acesso/` (functional-design, nfr-requirements, nfr-design, infrastructure-design).
- **Dependências já prontas:**
  - U1: config com trava de mock, erros `problem+json`, rotas fechadas, `createHttpApp`, Kysely e migrações, travas e agendador de rotinas, métricas EMF, `cockatiel`
  - U2: `RateLimiter` (PostgreSQL), IP do cliente, `IdentityProvider` (mock e Cognito), autenticador `jwt`, `AccountCreationService`, cliente HTTP do app com renovação única, `SessionProvider`, telas e Appium
  - U3: `GET /v1/accounts/me` com `nextStep`, `AccountGate` e rota inicial, `DELETE /v1/push-tokens/current`, `useStartVerification`, `fakeOnboardingApi`, `renderApp`, `run-e2e.sh` com worker
- **Tabelas da U4** (migração `004_auth_sessions`): `login_lockouts` e `refresh_token_families`. Nenhuma coluna nova em `accounts`.
- **Rotas novas:** `POST /v1/auth/sessions`, `POST /v1/auth/sessions/refresh`, `DELETE /v1/auth/sessions/current` e `GET /v1/home`.
- **Rotina nova:** `AuthCleanupJob` (trava 2007).
- **Ambiente de execução:** local, com PostgreSQL do Docker Compose e `ADAPTER_IDENTITY=mock`. O Cognito real só no Build and Test (U1b). O `services/backend/.env` **não é aberto** por mim.
- **Decisões de código que o plano fixa:**
  - O `IdentityProvider` ganha só `refresh` e `revoke`. O `ownerOf` do Functional Design **não entra na porta**: o dono do refresh token vem da tabela `refresh_token_families` (NFR Design, seção 2). `refresh` devolve um novo refresh token **opcional** (sem rotação, o token continua o mesmo).
  - O hash do refresh token é SHA-256 em hexadecimal. O token nunca é gravado nem logado.
  - O `jwtAuthenticator` não muda (risco aceito U4-NFR-SEG-08).
  - O piso de tempo (`minDuration`) recebe relógio e `sleep` por parâmetro, para testar sem esperar.
  - O primeiro nome é `firstName(fullName)`, função pura (palavra inicial, sem espaços).
- **Política de execução (pedido do usuário):** cada passo roda **só os testes afetados**. A suíte completa, a integração, o prettier, o lint e o typecheck rodam **uma vez** no passo 28. Nenhum teste é repetido sem necessidade. O Appium no simulador só roda se o usuário pedir (o usuário cancelou a execução na U3), mas os cenários são escritos e conferidos por typecheck.
## Estrutura nova ou alterada
```
services/backend/
  src/migrations/004_auth_sessions.ts, index.ts (alterado), modules/database.ts (alterado)
  src/platform/config/{schema,index,auth}.ts           (limites, LOGIN_FAILURE_MIN_MS, AppConfig.auth)
  src/platform/observability/{logger,auth-metrics}.ts  (redact cpfKey e tokenHash; métricas de acesso)
  src/platform/http/min-duration.ts                    (piso de tempo)
  src/modules/auth/domain/{lockout,identity}.ts        (escada e reserva; port ampliado)
  src/modules/auth/application/{login-service,session-service}.ts
  src/modules/auth/application/ports.ts                (LockoutRepository, TokenFamilyRepository)
  src/modules/auth/adapters/external/{mock,cognito}-identity-provider.ts   (refresh e revoke)
  src/modules/auth/adapters/persistence/{pg-lockout,pg-token-family}.ts
  src/modules/auth/adapters/http/routes.ts             (auth)
  src/modules/auth/jobs/auth-cleanup.ts
  src/modules/account/domain/first-name.ts, application/home-service.ts, adapters/http/routes.ts (home)
  src/services/account-creation-service.ts            (usa SessionService.issue)
  src/composition/{api,worker}.ts, entrypoints         (wiring)
  tests/{unit,property,integration}/u4-*.ts, tests/support/u4-memory.ts
apps/mobile/
  src/features/auth/{api,SignInPrefillProvider,useSignOut,messages}.ts(x), screens/SignInScreen.tsx, SignOutButton.tsx
  src/shared/session/SessionProvider.tsx (expiredReason), src/shared/api/ApiProvider.tsx (motivo)
  src/features/kyc/screens/HomeScreen.tsx + as telas do KYC (botão Sair)
  app/sign-in.tsx, app/home.tsx, __tests__/auth.test.tsx, test-utils/fakeOnboardingApi.ts (rotas de acesso)
e2e/native/specs/auth.e2e.ts, helpers, scripts/run-e2e.sh
.env.example, README.md, aidlc-docs/construction/u4-acesso/code/code-summary.md
```
## Passos
### Parte A: configuração, observabilidade e banco
- [x] **Step 1:** estender a configuração: `RATE_LIMIT_LOGIN_PER_IP_MINUTE` (20), `RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR` (100), `RATE_LIMIT_REFRESH_PER_IP_MINUTE` (60) e `LOGIN_FAILURE_MIN_MS` (600, de 0 a 5000) no schema e em `AppConfig.auth`. Testes de configuração: valores padrão e limites.
- [x] **Step 2:** observabilidade: `cpfKey` e `tokenHash` na lista de redação do logger, `authMetrics` (`LoginSucceeded`, `LoginFailed`, `LoginLocked` com `Level`, `LoginReservationReleased`, `RefreshSucceeded`, `RefreshReuseDetected`, `LogoutRevokeFailed`) e o registro de tentativa de login amostrado (prefixo de 8 caracteres da chave).
- [x] **Step 3:** migração `004_auth_sessions` (`login_lockouts` com CHECKs e índice em `last_failure_at`; `refresh_token_families` com `token_hash` único e índices em `family_id` e `account_id`), registro em `migrations/index.ts` e tipos no `database.ts`. Aplicar no PostgreSQL local.
### Parte B: domínio puro
- [x] **Step 4:** `domain/lockout.ts`: `lockDuration(level)`, `reserveAttempt(state, now)` (decaimento de 24 h, 3 erros sobem o nível, bloqueio gravado antes da chamada), `settleSuccess`, `releaseReservation` (R-LCK-02 a 07). Mais a chave HMAC do CPF (`cpfKeyOf`) e `account/domain/first-name.ts`.
- [x] **Step 5:** ampliar a porta `IdentityProvider` com `refresh(refreshToken)` e `revoke(refreshToken)` (resultado de `refresh` com `refreshToken` opcional), os tipos de resultado e a função `tokenHash`.
- [x] **Step 6:** `min-duration.ts`: espera até um piso desde o início, com `now` e `sleep` injetáveis (U4-NFR-SEG-03).
### Parte C: adapters
- [x] **Step 7:** `MockIdentityProvider`: rotação do refresh token com tolerância configurável, `revoke`, validade de 7 dias contada do login, scrypt contra hash fictício para usuário inexistente (mesmo trabalho com e sem conta).
- [x] **Step 8:** `CognitoIdentityProvider`: `refresh` (`GetTokensFromRefreshToken`), `revoke` (`RevokeToken`), mapeamento de `NotAuthorizedException` e `UserNotFoundException` para credencial recusada, política e breaker da U2, e resposta sem novo refresh token (rotação desligada).
- [x] **Step 9:** repositórios PostgreSQL: `PgLockoutRepository` (reserva em transação com `INSERT ... ON CONFLICT DO NOTHING` e `SELECT ... FOR UPDATE`, liquidação, devolução, limpeza) e `PgTokenFamilyRepository` (emitir, buscar por hash, marcar substituído, revogar família, limpeza).
### Parte D: casos de uso e API
- [x] **Step 10:** `SessionService`: `issue` (família nova), `refresh` (reuso com folga de 12 s, revoga a família, registra `RefreshReuseDetected`, aceita token anterior à U4 criando a família) e `revoke` (confere o dono pela tabela e responde sempre com sucesso).
- [x] **Step 11:** `LoginService`: limites por IP, CPF válido, reserva, busca da conta, autenticação (nome inexistente por chamada para CPF sem conta), liquidação (zera o bloqueio e grava a família), devolução quando o provedor está indisponível, piso de tempo nos erros de credencial e registro da tentativa.
- [x] **Step 12:** `HomeService` (`firstName` só para conta `APROVADA`, `403 ACCOUNT_NOT_APPROVED` para as demais) e a mudança no `AccountCreationService` da U2 para emitir a sessão pelo `SessionService.issue`.
- [x] **Step 13:** rotas HTTP com schemas estritos: `POST /v1/auth/sessions` e `POST /v1/auth/sessions/refresh` (públicas, com o motivo documentado e limites), `DELETE /v1/auth/sessions/current` e `GET /v1/home` (JWT).
- [x] **Step 14:** `AuthCleanupJob` (trava 2007) e a composição: `composeApi` e `composeWorker` ganham os módulos novos.
### Parte E: testes do backend
- [x] **Step 15:** testes unitários e de contrato: escada e reserva do bloqueio, `firstName`, `tokenHash`, piso de tempo, mock de identidade (rotação, tolerância, revogação) e `CognitoIdentityProvider` com cliente de SDK falso (sucesso, credencial recusada, usuário inexistente, 5xx, timeout, limite de taxa, resposta sem novo token).
- [x] **Step 16:** testes de casos de uso com repositórios em memória (`tests/support/u4-memory.ts`) e HTTP: cada cenário Gherkin de AUT-01 a AUT-06, incluindo os negativos e os de abuso (CPF sem conta com a mesma resposta, bloqueio por nível, reserva paralela, sessão aberta durante o bloqueio, reuso, repetição dentro da tolerância, logout idempotente e de token de outra conta, `GET /v1/home` por status, IDOR).
- [x] **Step 17:** testes de propriedades (fast-check, seed registrada): escada monotônica, limitada a 24 h e dobrando (PBT-05 e PBT-03), reserva, sucesso e devolução contra um modelo (PBT-06 e PBT-04), rotação e reuso contra um modelo com tolerância (PBT-06), igualdade da resposta com e sem conta (PBT-02) e primeiro nome.
- [x] **Step 18:** testes de integração com PostgreSQL: migração `004` e índices, 10 reservas paralelas do mesmo CPF com duas conexões (no máximo 3 chamadas ao provedor), decaimento de 24 h, limpeza, família de tokens, login e renovação completos pelo HTTP com o mock, `GET /v1/home` por status e conta criada pela U2 com família.
### Parte F: app
- [x] **Step 19:** `features/auth`: cliente da API (`login`, `logout`, `getHome`), `SignInPrefillProvider` (CPF só em memória, uso único), mensagens pt-br por `code` e o motivo `expired` no `SessionProvider` e no `ApiProvider`.
- [x] **Step 20:** `SignInScreen` e `app/sign-in.tsx` (CPF com máscara e validação, senha, bloqueio com horário e botão desabilitado até lá, faixa de sessão vencida, erros por `code`, link "Abrir conta"). O botão "Entrar" da tela de CPF já cadastrado repassa o CPF pelo `SignInPrefillProvider`.
- [x] **Step 21:** `useSignOut` e `SignOutButton` (push, revogação, limpeza da sessão e do cache), incluídos nas telas de início do KYC, espera, em análise, negada e tela inicial.
- [x] **Step 22:** `HomeScreen` com o primeiro nome por `GET /v1/home` e redirecionamento em `403`.
- [x] **Step 23:** testes do app: tela de login (cada erro e o bloqueio), destino depois do login em cada `nextStep`, sessão vencida, saída (com e sem falha de rede), repasse do CPF, tela inicial com e sem nome, e a regressão dos testes da U2 e da U3 que citam a tela provisória de login.
### Parte G: Appium, documentação e validação
- [ ] **Step 24:** cenários em `e2e/native/specs/auth.e2e.ts` (login em cada status com os CPFs do mock, erro de credencial, bloqueio na terceira tentativa com uma conta nova, logout e reabertura sem sessão) e ajustes do `run-e2e.sh` (limites altos de login por IP).
- [ ] **Step 25:** atualizar `.env.example`, `README.md` (variáveis, bloqueio, piso de tempo e configuração do Cognito) e escrever o resumo em `aidlc-docs/construction/u4-acesso/code/code-summary.md`.
- [ ] **Step 26:** corrigir a redação do `unit-of-work`/`business-rules` se a implementação divergir do design (por exemplo, `ownerOf`), registrando a mudança.
- [ ] **Step 27:** revisar contra o checklist das extensões (Security, Resiliency, PBT) e conferir o log de login em testes: sem CPF, senha, tokens nem a chave inteira.
- [ ] **Step 28:** validar, uma vez:
  - prettier, lint e typecheck dos 3 workspaces
  - testes dos 3 workspaces com 80% de cobertura e a integração do backend
  - push e pipeline verde no GitHub
  - **não rodam sem pedido:** Appium no simulador, build no iPhone e `kyc:smoke`
  - Android: continua pendente do JDK 17
## Mapeamento das histórias
| História | Passos |
|---|---|
| AUT-01 | 1, 2, 5, 6, 7, 8, 11, 13, 15, 16, 17, 19, 20, 23, 24 |
| AUT-02 | 5, 7, 8, 10, 13, 15, 16, 17, 18, 19, 23 |
| AUT-03 | 10, 13, 16, 21, 23, 24 |
| AUT-04 | 16, 20, 23, 24 (sem código novo no backend: `nextStep` da U3) |
| AUT-05 | 3, 4, 9, 11, 15, 16, 17, 18, 20, 23, 24 |
| AUT-06 | 4, 12, 13, 16, 22, 23 |
## Entregas verificáveis (do plano de unidades)
- login em cada status leva à tela certa (passos 16, 23, 24)
- o bloqueio segue 15 min, 30 min, 1 h até 24 h (passos 4, 15, 17)
- o logout revoga o refresh token (passos 10, 16, 18)
## Checklist de extensões
- **Security:** SECURITY-03 (redação), 08 (rotas públicas documentadas, sem enumeração, IDOR), 10 (sem dependência nova), 11 (limites por IP e bloqueio), 13 (limpeza e retenção), 14 (métricas e registro de tentativas) e 15 (falha fechada) são conferidos nos passos 2, 11, 13, 14 e 27.
- **Resiliency:** RESILIENCY-10 (timeouts, repetições e breaker do Cognito, devolução da reserva) nos passos 8, 11 e 15 e 16.
- **PBT:** passo 17, com seed registrada (PBT-08) e `fast-check` (PBT-09).
