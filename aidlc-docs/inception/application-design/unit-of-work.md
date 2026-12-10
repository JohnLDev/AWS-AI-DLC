# Unidades de trabalho

## Decisões (`unit-of-work-plan.md`)

| Decisão | Escolha |
|---|---|
| Divisão | Fatias verticais por épico, mais uma unidade de plataforma |
| Ordem na Construction | U1, U2, U3, U4 |
| Repositório | Monorepo com npm workspaces |
| Validação | Pacote compartilhado `packages/shared` |
| Desenvolvimento | Local (PostgreSQL em Docker Compose e mocks), com adapters trocáveis por configuração para os serviços reais na AWS |
| Teste e2e | Na etapa Build and Test, depois de todas as unidades |

Terminologia: o sistema tem dois **serviços** implantáveis (API e worker), que usam a mesma imagem. Os **módulos** são os 6 domínios do backend. As **unidades de trabalho** são agrupamentos para planejar e construir, e cada fatia passa por vários módulos.

---

## U1: Plataforma

- **Objetivo:** criar a base que todas as fatias usam: projetos, infraestrutura AWS e pipelines.
- **Responsabilidades:**
  - **Monorepo:** npm workspaces, TypeScript 6.0, Node 26, ESLint e Prettier.
  - **Esqueleto do backend:** componentes P1 a P7 (http, config com a trava de mock em produção, db, outbox, jobs, resilience, observability), entradas da API e do worker, `Dockerfile` e health checks.
  - **Esqueleto do app:** Expo SDK 58, Expo Router, dev client, plugin da Didit, `api-client`, `secure-store` e TanStack Query.
  - **Pacote compartilhado:** `packages/shared` com a estrutura e a validação de CPF e de idade, que a U2 completa.
  - **Ambiente local:** migrações e Docker Compose com PostgreSQL.
  - **Build Android:** JDK 17 ou EAS Build.
  - **Terraform:** VPC, RDS Multi-AZ, ECR, ECS da API e do worker, ALB com blue/green, Cognito, CloudWatch, Secrets Manager e SSM.
  - **GitHub Actions:** pipeline de PR, pipeline de deploy e proteção de branch.
- **Itens:** SET-01, SET-02, SET-03, INF-01 a INF-08, CI-01 a CI-03, AND-01.
- **Entrega verificável:**
  - um "hello" da API e do worker rodando no ECS, com deploy blue/green pelo pipeline
  - o app abrindo no simulador e no Android
  - os health checks passando
- **Estimativa:** até 43 h.

## U2: Cadastro e credenciais

- **Objetivo:** levar a pessoa do primeiro dado até a conta criada, com os aceites comprovados e a sessão aberta.
- **Histórias:** CAD-01 a CAD-05 e CRED-01 a CRED-04.
- **Módulos e partes:**
  - **`registration`:** completo. Rascunho, celular, descarte e limpeza de rascunhos expirados no worker.
  - **`consent`:** completo.
  - **`account`:** criação da conta, `existsByCpf` e registro inicial no histórico.
  - **`auth`:** `createIdentity` e `deleteIdentity`, validação de JWT (middleware) e **emissão dos tokens na criação da conta**, para que a U3 consiga chamar rotas autenticadas.
  - **`packages/shared`:** schemas de dados pessoais, endereço e celular.
  - **App:** telas de cadastro (M1), continuar e recomeçar.
- **Entrega verificável:** a pessoa termina o cadastro e a conta fica em `AGUARDANDO_VALIDACAO`, com usuário no Cognito, aceites com hash e tokens no aparelho.
- **Estimativa:** até 19 h de histórias. A emissão de tokens e o middleware JWT não têm história própria e podem passar da estimativa da CRED-04.

## U3: KYC e notificação

- **Objetivo:** validar a identidade pela Didit, refletir o resultado na conta e avisar a pessoa.
- **Histórias:** KYC-01 a KYC-08, NOT-01 e NOT-02.
- **Módulos e partes:**
  - **`kyc`:** completo, incluindo o mock pelo último dígito do CPF.
  - **`account`:** máquina de estados, `applyKycDecision`, histórico, nova tentativa, `getMyAccount` com `nextStep` e o evento no outbox.
  - **`notification`:** completo.
  - **Worker:** `OutboxDispatcher`, `KycReconciliationJob` e `MockReviewResolverJob`.
  - **App:** telas de KYC e de status (M2 e M3), `didit-adapter` (M7) e `push` (M8).
- **Entrega verificável:**
  - com o mock ativo, os CPFs terminados em 0 a 9 levam aos status esperados
  - o webhook com HMAC válido muda o status
  - o push chega quando a conta sai de "em análise"
- **Estimativa:** até 25 h.

## U4: Acesso

- **Objetivo:** permitir entrar com CPF e senha, manter e encerrar a sessão, retomar o cadastro e proteger o login.
- **Histórias:** AUT-01 a AUT-06.
- **Módulos e partes:**
  - **`auth`:** login, bloqueio progressivo, renovação e logout.
  - **App:** telas de login, bloqueio e tela inicial (M4), e a navegação pelo `nextStep`.
- **Entrega verificável:** login em cada status leva à tela certa, o bloqueio segue 15 min, 30 min, 1 h e assim por diante até 24 h, e o logout revoga o refresh token.
- **Estimativa:** até 14 h.

## Build and Test (depois das unidades)

- **Itens:** E2E-01 a E2E-03, com o fluxo completo em aparelho físico no sandbox da Didit, nos caminhos aprovado e negado.
- **Estimativa:** até 6 h.

## Resumo de esforço

| Unidade | Horas máximas |
|---|---|
| U1 Plataforma | 43 h |
| U2 Cadastro e credenciais | 19 h |
| U3 KYC e notificação | 25 h |
| U4 Acesso | 14 h |
| Build and Test (e2e) | 6 h |
| **Total** | **107 h** (a capacidade é de cerca de 64 h, risco aceito no Workflow Planning) |

A U1 concentra 40% do esforço e é pré-requisito das outras. Ela é o caminho crítico do workshop.

---

## Organização do código (greenfield)

```
/ (raiz do workspace)
├── package.json                 # npm workspaces
├── package-lock.json
├── docker-compose.yml           # PostgreSQL local
├── .nvmrc                       # Node 26
├── apps/
│   └── mobile/                  # Expo SDK 58
│       ├── app/                 # Expo Router: onboarding/, kyc/, status/, auth/, home
│       ├── src/features/        # onboarding, kyc, status, auth, home
│       ├── src/shared/          # api-client, secure-store, didit-adapter, push, queries
│       └── __tests__/
├── services/
│   └── backend/
│       ├── src/modules/         # registration, consent, account, kyc, auth, notification
│       │   └── <modulo>/        # domain/, application/, adapters/{http,persistence,external}/
│       ├── src/platform/        # http, config, db, outbox, jobs, resilience, observability
│       ├── src/entrypoints/     # api.ts, worker.ts
│       ├── migrations/
│       ├── tests/               # unit/, integration/, property/
│       └── Dockerfile
├── packages/
│   └── shared/                  # cpf, idade, schemas zod, tipos
├── infra/
│   └── terraform/
│       ├── modules/             # network, database, ecs, alb, cognito, observability, secrets
│       └── envs/workshop/
└── .github/
    └── workflows/               # pr.yml, deploy.yml
```

- O código de aplicação fica na raiz do workspace, e a documentação fica só em `aidlc-docs/`.
- As fatias verticais não têm pasta própria. Cada unidade escreve nos módulos e nas telas que lhe pertencem, conforme as listas acima.
- Os testes baseados em propriedades ficam em `tests/property/` (backend) e em `packages/shared`, separados dos testes de exemplo (PBT-10).
