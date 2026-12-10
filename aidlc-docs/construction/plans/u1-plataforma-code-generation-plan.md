# Code Generation Plan: U1 Plataforma (escopo local)

Este plano é a **fonte única da verdade** para a geração de código da U1 local. A parte AWS (Terraform INF-01 a INF-08 e o deploy CI-02) fica para a U1b.

## Contexto da unidade

- **Workspace root:** `/Users/john/Documents/john/AWS-AI-DLC` (greenfield; o repositório git já existe)
- **Organização:** monorepo com npm workspaces (`unit-of-work.md`)
- **Histórias:** nenhuma. Itens técnicos: SET-01, SET-02, SET-03, AND-01 (parcial: só a configuração, sem build) e CI-01 (sem deploy), CI-03
- **Entrega para as outras unidades:** os esqueletos, os componentes P1 a P7, `packages/shared`, o banco local, o shell do app e o pipeline de PR
- **Entidades no banco:** `outbox_events` e `job_runs`. As tabelas de domínio são criadas pelas migrações de U2, U3 e U4.
- **Design de referência:**
  - `u1-plataforma/functional-design/` (R1 a R9, F1 a F7)
  - `u1-plataforma/nfr-requirements/`
  - `u1-plataforma/nfr-design/`
- **Pré-requisito para validar:** o Docker precisa estar rodando para o PostgreSQL local e os testes de integração. Hoje o daemon do Docker está parado na máquina.

## Estrutura de arquivos

```
package.json, package-lock.json, .nvmrc, tsconfig.base.json, eslint.config.mjs, .prettierrc, .editorconfig, .gitignore, README.md, docker-compose.yml, .env.example
packages/shared/        src/{cpf.ts, age.ts, index.ts}, tests/{unit,property}/
services/backend/       src/platform/{config,observability,http,db,resilience,outbox,jobs}/, src/entrypoints/{api.ts,worker.ts}, migrations/, scripts/, tests/{unit,property,integration}/, Dockerfile
apps/mobile/            app/{_layout.tsx,index.tsx}, src/shared/{api-client,secure-store,session,query}/, __tests__/
.github/                workflows/pr.yml, dependabot.yml, pull_request_template.md
```

## Etapas

### Parte A: estrutura do monorepo
- [x] **Step 1:** criar a raiz do monorepo:
  - `package.json` com workspaces e scripts (`lint`, `typecheck`, `test`, `format`)
  - `.nvmrc` com 26.15.0
  - `tsconfig.base.json` com modo estrito
  - ESLint (flat config com typescript-eslint) e Prettier
  - `.editorconfig` e `.gitignore`, ignorando `.env`, builds e `node_modules`
  - `.env.example`, sem segredos
- [x] **Step 2:** criar o `docker-compose.yml` com PostgreSQL na versão major mais recente, com a imagem fixada por versão, volume local e health check.

### Parte B: `packages/shared` (SET-01, R7, R8)
- [x] **Step 3:** escrever a lógica de CPF em `cpf.ts`:
  - `normalizeCpf`, `validateCpf` (com os erros `INVALID_FORMAT`, `ALL_SAME_DIGITS` e `INVALID_CHECK_DIGIT`), `formatCpf` e `maskCpf`
  - um gerador para testes que permite escolher o último dígito (R7.7)
- [x] **Step 4:** escrever a lógica de idade em `age.ts`:
  - `isAdult(birthDate, now)` no fuso `America/Sao_Paulo`
  - a regra de 29 de fevereiro (R8.4)
  - a validação de data
- [x] **Step 5:** escrever os testes de exemplo (`tests/unit`) e os testes de propriedades com fast-check (`tests/property`), cobrindo as propriedades da tabela PBT-01 sobre CPF e idade:
  - geradores de domínio reutilizáveis (PBT-07)
  - seed registrada (PBT-08)
  - oráculo para a idade (PBT-05)

### Parte C: backend, componentes de plataforma (SET-01)
- [x] **Step 6:** criar o pacote `services/backend`, com as dependências exatas (Express, zod, pino, cockatiel, Kysely, pg) e as de desenvolvimento (jest, ts-jest, supertest, fast-check).
- [x] **Step 7:** criar `platform/config`:
  - schema zod do `AppConfig` (E1), lido do ambiente e de `.env` no local
  - trava R1: `APP_ENV` válido, mocks só em `local` e `workshop`, e o log `CONFIG_STARTUP_REFUSED`
  - adapters de leitura de SSM e Secrets Manager, ativados por configuração e só usados quando houver AWS
- [x] **Step 8:** criar `platform/observability`:
  - logger pino com `redact` (lista do NFR Design) e campos `service` e `correlationId`
  - métricas no formato EMF (Embedded Metric Format)
- [x] **Step 9:** criar `platform/http`:
  - fábrica do app Express
  - ID de correlação (R3)
  - limite de corpo de 100 KB
  - `ApiProblem` e o tratador global (R2)
  - helper de validação com zod
  - rotas fechadas por padrão (`publicRoute` explícito)
  - `/health` e `/health/deep` (R4)
- [x] **Step 10:** criar `platform/db`:
  - pool `pg` com TLS configurável, `statement_timeout` de 2 s e tamanhos de pool por serviço
  - instância do Kysely
  - helper de transação
  - runner de migrações
- [x] **Step 11:** criar `platform/resilience`, com as fábricas de políticas cockatiel (timeout, retentativa e circuit breaker) e os valores do NFR Design.
- [x] **Step 12:** criar `platform/outbox`:
  - `OutboxWriter` (na transação)
  - `OutboxDispatcher` (lotes de 20, `FOR UPDATE SKIP LOCKED`, backoff de 5 s × 2^n com jitter, limite de 10, ordem por conta, intervalos de 1 s e 5 s)
  - registro de consumidores por tipo
- [x] **Step 13:** criar `platform/jobs`:
  - runner com `pg_try_advisory_lock` em conexão dedicada e timeout por rotina
  - registro de `JobRun`
  - agendador do worker
- [x] **Step 14:** criar as entradas:
  - `entrypoints/api.ts`: inicialização F1 e publicação da métrica de saúde profunda a cada 60 s
  - `entrypoints/worker.ts`: inicialização F1, dispatcher e agendador, por enquanto sem rotinas de domínio
  - encerramento controlado em erro fatal
- [x] **Step 15:** criar a migração inicial `001_platform`, com as tabelas `outbox_events` e `job_runs`, sem dados pessoais. Ela precisa ser compatível com a versão anterior.
- [x] **Step 16:** criar o script administrativo `scripts/outbox-reprocess.ts` (RB-06), que volta os eventos `FALHOU` para `PENDENTE` informados por `id`. Ele registra quem executou e quando.

### Parte D: testes do backend
- [x] **Step 17:** escrever os testes unitários:
  - trava de configuração
  - formato de erro e tratador global (sem vazar a mensagem da exceção)
  - ID de correlação
  - limite de corpo
  - health checks com supertest
  - cálculo de backoff
  - política de resiliência
- [x] **Step 18:** escrever os testes de propriedades:
  - invariante da trava de configuração
  - máquina de estados do outbox contra um modelo (PBT-06)
  - backoff dentro dos limites do jitter
  - erro 500 sem texto da exceção
  - payload do outbox sem campos de dados pessoais
- [x] **Step 19:** escrever os testes de integração com o PostgreSQL do Docker Compose:
  - migrações
  - outbox com 2 dispatchers concorrentes sem entrega dupla
  - trava de rotina com 2 runners
  - saúde profunda

  Esses testes são pulados com aviso se não houver banco disponível.

### Parte E: container
- [x] **Step 20:** criar o `services/backend/Dockerfile`:
  - build multi-stage com `node:26` e runtime `gcr.io/distroless/nodejs26-debian13:nonroot`, ambos fixados por digest
  - build para `linux/arm64` e `linux/amd64`
  - comandos separados para a API e o worker
  - `.dockerignore`

### Parte F: app mobile (SET-02, AND-01 parcial)
- [x] **Step 21:** criar o `apps/mobile` com Expo SDK 58 (template TypeScript) e adicionar:
  - `expo-router`, `expo-dev-client`, `@didit-protocol/sdk-react-native` com o config plugin e a permissão de câmera
  - `expo-secure-store` e `@tanstack/react-query`
  - `@kyc/shared` (workspace)
  - identificadores `br.com.luby.kyc` e configuração do Android para o JDK 17 e o EAS Build, documentada sem gerar o build
- [x] **Step 22:** criar o shell do app:
  - `app/_layout.tsx` com QueryProvider, SessionProvider e ErrorBoundary
  - `app/index.tsx` com a rota inicial (boas-vindas, rascunho ou sessão)
  - `secure-store` com as chaves definidas
  - `api-client` com problem+json, timeout de 15 s e renovação única compartilhada (R9, F7)
  - tela de erro genérica, com `testID` e rótulos de acessibilidade
- [x] **Step 23:** escrever os testes do app com jest-expo e React Native Testing Library:
  - `api-client`: renovação única com chamadas simultâneas, falha da renovação levando ao login e sem laço na rota de renovação
  - `SessionProvider` e a rota inicial
  - `ErrorBoundary`
- [x] **Step 24:** rodar o `expo-doctor` e o typecheck do app.

### Parte G: CI e gestão de mudanças (CI-01 sem deploy, CI-03)
- [x] **Step 25:** criar `.github/workflows/pr.yml`:
  - actions fixadas por SHA
  - Node da `.nvmrc`
  - `npm ci`, lint, typecheck e testes com cobertura mínima de 80% no backend e no shared
  - serviço PostgreSQL para a integração
  - seed do PBT registrada
  - Trivy em `fs` e na imagem (falha em CRITICAL ou HIGH com correção), com `.trivyignore`
  - SBOM CycloneDX como artefato
- [x] **Step 26:** criar `.github/dependabot.yml` (npm, GitHub Actions e Docker, semanal) e `.github/pull_request_template.md` (o que, por que, risco, nota de rollback, migração).

  A proteção de branch fica documentada no README, porque é configurada no GitHub e não no repositório.

### Parte H: documentação e validação
- [x] **Step 27:** escrever o `README.md` da raiz (como rodar localmente, scripts, estrutura, ambientes e mocks) e o resumo da geração em `aidlc-docs/construction/u1-plataforma/code/code-summary.md`.
- [x] **Step 28:** validar localmente:
  - `npm install`, lint, typecheck e testes unitários e de propriedades
  - com o Docker rodando, `docker compose up`, migrações e testes de integração
  - build da imagem Docker, se o Docker estiver disponível
  - os resultados, incluindo o que não pôde rodar, ficam registrados no `code-summary.md`

## Fora deste plano (U1b e outras unidades)

- Terraform (INF-01 a INF-08), pipeline de deploy blue/green (CI-02) e as 7 perguntas pendentes de infraestrutura
- módulos de domínio, rotas e telas de negócio (U2, U3, U4)
- build Android em aparelho ou EAS (AND-01, fase de build)
