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
```

## Etapas

### Parte A: `packages/shared`
- [ ] **Step 1:** escrever a normalização de texto (R-PER-01, R-ADR-03) e as regras do nome em `text.ts`.
- [ ] **Step 2:** escrever o celular em `phone.ts`: lista de DDDs válidos, normalização para E.164 e formatação (R-PHN-01).
- [ ] **Step 3:** escrever as máscaras de entrada em `masks.ts` (CPF, data DD/MM/AAAA para ISO, celular, CEP, reais para centavos) e as regras de senha em `password.ts` (tamanho, CPF e datas proibidas, R-PWD-01 e R-PWD-02).
- [ ] **Step 4:** escrever os schemas zod de dados pessoais, endereço, celular, código, aceites e senha (U2-NFR-SEG-10), e acrescentar `zod` como dependência do `packages/shared`.
- [ ] **Step 5:** escrever os testes de exemplo e de propriedades:
  - ida e volta do celular e das máscaras
  - idempotência da normalização
  - invariantes da senha (PBT-02, 03, 04, 07)

### Parte B: plataforma do backend
- [ ] **Step 6:** criar a resolução do IP do cliente (`CloudFront-Viewer-Address` ou socket, com IPv6 reduzido a `/64` e falha fechada) e incluir `CLIENT_IP_SOURCE`, os peppers e os limites no schema de config. Sem pepper, o processo não inicia.
- [ ] **Step 7:** criar o limitador de taxa: janela fixa atômica com HMAC, contagem de CPFs diferentes, métrica `RateLimited` e limpeza.
- [ ] **Step 8:** criar a migração `002_registration`:
  - as tabelas, índices e restrições do `domain-entities.md`
  - a função e os gatilhos de imutabilidade (linha e `TRUNCATE`)
  - os documentos de exemplo publicados (Termos de uso 1.0.0 e Política de privacidade 1.0.0, com `content_hash`)

### Parte C: módulos de domínio (lógica)
- [ ] **Step 9:** escrever a lógica de domínio do `registration`:
  - entidade do rascunho e etapa atual (R-DRF-06)
  - token e hash
  - regras do código do celular (estados, tentativas, validade, intervalo)
- [ ] **Step 10:** escrever a lógica de domínio do `consent`: JSON canônico, `record_hash` (R-CON-05) e verificação da prova (R-CON-07).
- [ ] **Step 11:** escrever a lógica de domínio do `account` (criação com status inicial e histórico) e do `auth`:
  - política de senha
  - prefixo k-anonimato da Pwned Passwords
  - claims do token

### Parte D: adapters
- [ ] **Step 12:** criar os repositórios Kysely de `registration`, `consent` (só inserção), `account` e `identity_intents`.
- [ ] **Step 13:** criar os adapters externos:
  - `IdentityProvider` mock (scrypt, RS256 com jose) e Cognito (SDK `Admin*`, com a política cockatiel do Cognito)
  - `BreachedPasswordChecker` (Pwned Passwords com `Add-Padding`, timeout de 2 s, breaker de 5 falhas e 60 s)
  - `PhoneCodeSender` simulado e real, que recusa iniciar
- [ ] **Step 14:** criar o autenticador `jwt` (jose, só RS256, `exp` com 30 s de tolerância, `iss`, `client_id`, `token_use`, JWKS em cache) e o autenticador `draft` (`X-Registration-Token`).

### Parte E: casos de uso e API
- [ ] **Step 15:** escrever os casos de uso do rascunho: criar, ler, dados pessoais (CAD-02 com limite), endereço, pedir e confirmar código (com a linha travada), aceites e descartar.
- [ ] **Step 16:** escrever o `AccountCreationService` (F-U2-4):
  - intenção de identidade, Cognito e transação
  - compensação
  - CPF concorrente
  - repetição segura
  - emissão dos tokens
  - limpeza dos dados pessoais do rascunho
- [ ] **Step 17:** escrever a pré-checagem de senha e as rotas HTTP das 11 operações, com os schemas e os códigos de erro da tabela da U2.
- [ ] **Step 18:** escrever as rotinas do worker (`DraftCleanupJob`, `RateLimitCleanupJob`, `IdentityReconcileJob`, com chaves de trava 2001 a 2003) e a composição (`composition/api.ts` e `composition/worker.ts`), ligadas às entradas da U1.

### Parte F: testes do backend
- [ ] **Step 19:** escrever os testes unitários dos casos de uso com repositórios em memória: cada cenário Gherkin das histórias CAD e CRED, incluindo os negativos e os de abuso.
- [ ] **Step 20:** escrever os testes de propriedades:
  - ciclo de vida do código do celular contra um modelo (PBT-06)
  - limitador sem passar do limite (PBT-06)
  - hash do aceite com determinismo, sensibilidade e ida e volta (PBT-02, 03)
  - etapa do rascunho
- [ ] **Step 21:** escrever os testes de integração com PostgreSQL:
  - migração
  - gatilhos (`UPDATE`, `DELETE` e `TRUNCATE` recusados)
  - fluxo HTTP completo do cadastro até `201` com tokens válidos no `jwt`
  - CPF concorrente
  - compensação e conciliação de intenções
  - limites de taxa
  - limpeza de rascunhos

### Parte G: app
- [ ] **Step 22:** escrever o cliente da API do cadastro (`features/onboarding/api.ts`), o `OnboardingProvider` (rascunho pelo TanStack Query e senha só em memória) e o mapa de mensagens dos códigos da U2.
- [ ] **Step 23:** escrever as telas `personal-data`, `address`, `phone`, `phone-code`, `password`, `consents` e `resume`:
  - react-hook-form com zod e as máscaras do shared
  - barra de progresso
  - acessibilidade e `testID`
- [ ] **Step 24:** ligar a navegação:
  - "Abrir conta" nas boas-vindas
  - retomada do rascunho na rota inicial
  - tela `kyc/start` provisória para a U3
  - `signIn` e `clearDraft` ao criar a conta
- [ ] **Step 25:** escrever os testes do app: cada tela (validação, erros por `code`, voltar sem perder dados), o fluxo completo com API simulada, recomeçar e a senha que não persiste.

### Parte H: documentação e validação
- [ ] **Step 26:** atualizar o `.env.example` (peppers, limites, `CLIENT_IP_SOURCE`, `PWNED_CHECK_ENABLED`) e o README, e escrever o resumo em `aidlc-docs/construction/u2-cadastro/code/code-summary.md`.
- [ ] **Step 27:** validar:
  - instalação limpa, prettier, lint e typecheck
  - testes dos 3 workspaces com 80% de cobertura
  - integração
  - build da imagem Docker
  - fluxo manual com `curl` contra a API local, do rascunho até a conta com tokens
  - build do app iOS no simulador, com uma captura de tela do cadastro

## Mapeamento das histórias

| História | Passos |
|---|---|
| CAD-01 | 1, 3, 4, 9, 15, 17, 19, 23 |
| CAD-02 | 7, 15, 17, 19, 21, 23 |
| CAD-03 | 1, 4, 15, 23 |
| CAD-04 | 2, 9, 13, 15, 20, 21, 23 |
| CAD-05 | 9, 15, 18, 22, 23, 24 |
| CRED-01 | 3, 11, 13, 17, 23 |
| CRED-02 | 8, 15, 23 |
| CRED-03 | 8, 10, 12, 20, 21 |
| CRED-04 | 11, 13, 14, 16, 18, 21, 24 |

## Fora deste plano

- Login, renovação, logout e bloqueio (U4)
- KYC, status e push (U3)
- Criação dos recursos AWS (U1b)
- Envio real de SMS (fora do escopo do workshop)
