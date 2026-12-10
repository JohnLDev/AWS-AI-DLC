# Code Generation Plan: U2 Cadastro e credenciais

Este plano é a **fonte única da verdade** para a geração de código da U2.

## Contexto da unidade

- **Workspace root:** `/Users/john/Documents/john/AWS-AI-DLC`. O monorepo da U1 já existe e os arquivos dele são **modificados no lugar** quando necessário.
- **Histórias:** CAD-01 a CAD-05 e CRED-01 a CRED-04.
- **Dependências da U1 usadas:** config com trava de mock, http (erros, rotas fechadas, validação), db (Kysely, migrações), jobs (travas), resilience (cockatiel), observability e o `api-client` do app.
- **Entrega para a U3 e a U4:**
  - autenticador `jwt`
  - `account.existsByCpf`, `account.findIdByCpf` e `createAccount`
  - port `IdentityProvider` com os adapters mock e Cognito
  - tokens na criação da conta
- **Tabelas da U2** (migração `002_registration`):
  - `registration_drafts`, `phone_verification_codes`
  - `consent_documents`, `consent_document_current`, `consent_records`
  - `accounts`, `account_status_history`
  - `rate_limit_counters`, `identity_intents`
  - gatilhos de imutabilidade e documentos de exemplo
- **Design de referência:** `aidlc-docs/construction/u2-cadastro/` (functional-design, nfr-requirements, nfr-design, infrastructure-design).
- **Ambiente de execução:**
  - local, com PostgreSQL do Docker Compose e `ADAPTER_IDENTITY=mock`
  - o adapter Cognito é escrito e testado com cliente simulado, e só roda de verdade depois da U1b
  - a Pwned Passwords real é usada só manualmente; nos testes automatizados ela é simulada

## Estrutura nova

```
packages/shared/src/
  text.ts, phone.ts, masks.ts, password.ts, schemas/registration.ts        (+ testes unit e property)
services/backend/src/
  migrations/002_registration.ts
  platform/http/client-ip.ts, platform/rate-limit/{limiter.ts, repository.ts}
  modules/registration/{domain,application,adapters/{http,persistence,external}}/
  modules/consent/{domain,application,adapters/{http,persistence}}/
  modules/account/{domain,application,adapters/persistence}/
  modules/auth/{domain,application,adapters/{http,external}}/
  modules/registration/jobs/draft-cleanup.ts, modules/auth/jobs/identity-reconcile.ts, platform/rate-limit/cleanup-job.ts
  composition/{api.ts, worker.ts}           (montagem dos módulos)
services/backend/tests/{unit,property,integration}/u2-*.test.ts
apps/mobile/app/onboarding/{_layout,resume,personal-data,address,phone,phone-code,password,consents}.tsx, app/kyc/start.tsx
apps/mobile/src/features/onboarding/{api.ts, OnboardingProvider.tsx, components/*, errors.ts}
apps/mobile/__tests__/onboarding/*.test.tsx
e2e/native/{wdio.ios.conf.ts, wdio.android.conf.ts, helpers/*, fixtures.ts, specs/onboarding/*.e2e.ts, scripts/*}
.github/workflows/e2e-native.yml
```

## Etapas

### Parte A: `packages/shared`
- [x] **Step 1:** escrever a normalização de texto (R-PER-01, R-ADR-03) e as regras do nome em `text.ts`.
- [x] **Step 2:** escrever o celular em `phone.ts`: lista de DDDs válidos, normalização para E.164 e formatação (R-PHN-01).
- [x] **Step 3:** escrever as máscaras de entrada em `masks.ts` (CPF, data DD/MM/AAAA para ISO, celular, CEP, reais para centavos) e as regras de senha em `password.ts` (tamanho, CPF e datas proibidas, R-PWD-01 e R-PWD-02).
- [x] **Step 4:** escrever os schemas zod de dados pessoais, endereço, celular, código, aceites e senha (U2-NFR-SEG-10), e acrescentar `zod` como dependência do `packages/shared`.
- [x] **Step 5:** escrever os testes de exemplo e de propriedades:
  - ida e volta do celular e das máscaras
  - idempotência da normalização
  - invariantes da senha (PBT-02, 03, 04, 07)

### Parte B: plataforma do backend
- [x] **Step 6:** criar a resolução do IP do cliente (`CloudFront-Viewer-Address` ou socket, com IPv6 reduzido a `/64` e falha fechada) e incluir `CLIENT_IP_SOURCE`, os peppers e os limites no schema de config. Sem pepper, o processo não inicia.
- [x] **Step 7:** criar o limitador de taxa: janela fixa atômica com HMAC, contagem de CPFs diferentes, métrica `RateLimited` e limpeza.
- [x] **Step 8:** criar a migração `002_registration`:
  - as tabelas, índices e restrições do `domain-entities.md`
  - a função e os gatilhos de imutabilidade (linha e `TRUNCATE`)
  - os documentos de exemplo publicados (Termos de uso 1.0.0 e Política de privacidade 1.0.0, com `content_hash`)

### Parte C: módulos de domínio (lógica)
- [x] **Step 9:** escrever a lógica de domínio do `registration`:
  - entidade do rascunho e etapa atual (R-DRF-06)
  - token e hash
  - regras do código do celular (estados, tentativas, validade, intervalo)
- [x] **Step 10:** escrever a lógica de domínio do `consent`: JSON canônico, `record_hash` (R-CON-05) e verificação da prova (R-CON-07).
- [x] **Step 11:** escrever a lógica de domínio do `account` (criação com status inicial e histórico) e do `auth`:
  - política de senha
  - prefixo k-anonimato da Pwned Passwords
  - claims do token

### Parte D: adapters
- [x] **Step 12:** criar os repositórios Kysely de `registration`, `consent` (só inserção), `account` e `identity_intents`.
- [x] **Step 13:** criar os adapters externos:
  - `IdentityProvider` mock (scrypt, RS256 com jose) e Cognito (SDK `Admin*`, com a política cockatiel do Cognito)
  - `BreachedPasswordChecker` (Pwned Passwords com `Add-Padding`, timeout de 2 s, breaker de 5 falhas e 60 s)
  - `PhoneCodeSender` simulado e real, que recusa iniciar
- [x] **Step 14:** criar o autenticador `jwt` (jose, só RS256, `exp` com 30 s de tolerância, `iss`, `client_id`, `token_use`, JWKS em cache) e o autenticador `draft` (`X-Registration-Token`).

### Parte E: casos de uso e API
- [x] **Step 15:** escrever os casos de uso do rascunho: criar, ler, dados pessoais (CAD-02 com limite), endereço, pedir e confirmar código (com a linha travada), aceites e descartar.
- [x] **Step 16:** escrever o `AccountCreationService` (F-U2-4):
  - intenção de identidade, Cognito e transação
  - compensação
  - CPF concorrente
  - repetição segura
  - emissão dos tokens
  - limpeza dos dados pessoais do rascunho
- [x] **Step 17:** escrever a pré-checagem de senha e as rotas HTTP das 11 operações, com os schemas e os códigos de erro da tabela da U2.
- [x] **Step 18:** escrever as rotinas do worker (`DraftCleanupJob`, `RateLimitCleanupJob`, `IdentityReconcileJob`, com chaves de trava 2001 a 2003) e a composição (`composition/api.ts` e `composition/worker.ts`), ligadas às entradas da U1.

### Parte F: testes do backend
- [x] **Step 19:** escrever os testes unitários dos casos de uso com repositórios em memória: cada cenário Gherkin das histórias CAD e CRED, incluindo os negativos e os de abuso.
- [x] **Step 20:** escrever os testes de propriedades:
  - ciclo de vida do código do celular contra um modelo (PBT-06)
  - limitador sem passar do limite (PBT-06)
  - hash do aceite com determinismo, sensibilidade e ida e volta (PBT-02, 03)
  - etapa do rascunho
- [x] **Step 21:** escrever os testes de integração com PostgreSQL:
  - migração
  - gatilhos (`UPDATE`, `DELETE` e `TRUNCATE` recusados)
  - fluxo HTTP completo do cadastro até `201` com tokens válidos no `jwt`
  - CPF concorrente
  - compensação e conciliação de intenções
  - limites de taxa
  - limpeza de rascunhos

### Parte G: app
- [x] **Step 22:** escrever o cliente da API do cadastro (`features/onboarding/api.ts`), o `OnboardingProvider` (rascunho pelo TanStack Query e senha só em memória) e o mapa de mensagens dos códigos da U2.
- [x] **Step 23:** escrever as telas `personal-data`, `address`, `phone`, `phone-code`, `password`, `consents` e `resume`:
  - react-hook-form com zod e as máscaras do shared
  - barra de progresso
  - acessibilidade e `testID`
- [x] **Step 24:** ligar a navegação:
  - "Abrir conta" nas boas-vindas
  - retomada do rascunho na rota inicial
  - tela `kyc/start` provisória para a U3
  - `signIn` e `clearDraft` ao criar a conta
- [x] **Step 25:** escrever os testes do app: cada tela (validação, erros por `code`, voltar sem perder dados), o fluxo completo com API simulada, recomeçar e a senha que não persiste.

### Parte H: automação de interface nativa com Appium (NFR-TST-07)

O Appium automatiza o **app nativo** pelo XCUITest (iOS) e pelo UiAutomator2 (Android), usando os `testID` já existentes. O app não precisa de build web. Só a prova de vida, que exige câmera real, continua no e2e manual em aparelho (E2E-02). Essa opção substituiu o Playwright por decisão do usuário (opção A).

**Pré-requisitos locais:**
- JDK 17. A máquina tem só o 8 e o 11.
- Uma imagem de emulador Android. O SDK já tem a `android-33`.
- O Xcode 27.2 e o simulador iOS, que já estão instalados.

- [x] **Step 26:** criar o pacote `e2e/native`:
  - Appium 4.1.0 com os drivers `xcuitest` 13.9.1 e `uiautomator2` 10.7.1, instalados no pacote (`APPIUM_HOME` local, nada global)
  - WebdriverIO 10.2.0 com `@wdio/appium-service` e Mocha, em TypeScript
  - configurações `wdio.ios.conf.ts` (simulador, `.app` de Release com assinatura ad hoc) e `wdio.android.conf.ts` (emulador, APK de Release)
  - seletores pelo `testID`: `~testID` (accessibility id) no iOS e `resource-id` no Android
  - helpers com espera explícita (sem `sleep` fixo), rolagem até o elemento e teclado escondido antes de tocar
  - fixture que gera um CPF válido por teste
  - captura de tela, `page source` e log do Appium guardados só em falha
- [x] **Step 27:** preparar os builds de teste:
  - script `e2e/native/scripts/build-ios.sh`, com `expo prebuild`, `pod install` e `xcodebuild` Release para o simulador, assinado ad hoc
  - script `build-android.sh`, com `expo prebuild` e `./gradlew assembleRelease` (JDK 17)
  - o app de teste aponta para a API local com mocks e `FLAG_PHONE_CODE_SIMULATED=true`: `10.0.2.2` no emulador Android e `localhost` no simulador iOS
  - um script único `npm run e2e:ios` / `e2e:android` sobe a API, instala o app e roda os testes
- [x] **Step 28:** escrever os cenários do cadastro em Appium, ligados às histórias:
  - fluxo completo das boas-vindas até a conta criada, com os tokens no Keychain ou no Keystore (verificado ao reabrir o app) e a tela `kyc/start` (CAD-01, CAD-03, CAD-04, CRED-01, CRED-02, CRED-04)
  - CPF inválido e menor de idade (CAD-01)
  - CPF já cadastrado (CAD-02)
  - voltar sem perder dados (CAD-03)
  - código errado e reenvio só após 60 s (CAD-04)
  - **retomar o rascunho depois de fechar e reabrir o app** e recomeçar o cadastro (CAD-05), que só o nativo cobre
  - senha fraca (CRED-01)
  - aceite só de um documento (CRED-02)
  - checagem de que todo elemento interativo das telas do cadastro tem rótulo de acessibilidade (U1-NFR-USA-01)
- [x] **Step 29:** criar o workflow `.github/workflows/e2e-native.yml`:
  - **Android**, em todo PR: runner Ubuntu com KVM, emulador por `reactivecircus/android-emulator-runner` fixado por SHA, cache do Gradle, PostgreSQL como serviço. Vira check obrigatório da `main`.
  - **iOS**, em push na `main` e por acionamento manual: runner macOS, para controlar o custo
  - artefatos de falha (capturas, page source, logs) com retenção de 14 dias
  - actions fixadas por SHA, como no pipeline da U1

### Parte I: documentação e validação
- [x] **Step 30:** atualizar o `.env.example` (peppers, limites, `CLIENT_IP_SOURCE`, `PWNED_CHECK_ENABLED`) e o README (como rodar os testes Appium e os pré-requisitos), e escrever o resumo em `aidlc-docs/construction/u2-cadastro/code/code-summary.md`.
- [x] **Step 31:** validar:
  - instalação limpa, prettier, lint e typecheck
  - testes dos 3 workspaces com 80% de cobertura
  - integração
  - **Appium no simulador iOS e no emulador Android**
  - build Android de Release (resolve a pendência AND-01)
  - build da imagem Docker
  - fluxo manual com `curl`, do rascunho até a conta com tokens
  - build do app iOS no simulador, com uma captura de tela do cadastro
  - pipeline verde no GitHub

## Mapeamento das histórias

| História | Passos |
|---|---|
| CAD-01 | 1, 3, 4, 9, 15, 17, 19, 23, 28 |
| CAD-02 | 7, 15, 17, 19, 21, 23, 28 |
| CAD-03 | 1, 4, 15, 23, 28 |
| CAD-04 | 2, 9, 13, 15, 20, 21, 23, 28 |
| CAD-05 | 9, 15, 18, 22, 23, 24, 28 |
| CRED-01 | 3, 11, 13, 17, 23, 28 |
| CRED-02 | 8, 15, 23, 28 |
| CRED-03 | 8, 10, 12, 20, 21 |
| CRED-04 | 11, 13, 14, 16, 18, 21, 24, 28 |

## Fora deste plano

- Login, renovação, logout e bloqueio (U4)
- KYC, status e push (U3)
- Criação dos recursos AWS (U1b)
- Envio real de SMS (fora do escopo do workshop)
