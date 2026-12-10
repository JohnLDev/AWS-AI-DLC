# Unit of Work Plan

Base: `application-design.md` (monólito modular com 6 módulos, processos API e worker, app Expo), `stories.md` (25 histórias e 18 itens técnicos) e um time de 4 pessoas.

Cada unidade passa, na Construction, por Functional Design, NFR Requirements, NFR Design, Infrastructure Design e Code Generation, nessa ordem, antes de a próxima unidade começar.

## Perguntas

## Question 1
Como dividir o sistema em unidades de trabalho?

A) **Quatro unidades por camada**, uma por pessoa:
- U1 Plataforma: setup, Terraform e CI/CD
- U2 Backend: API e worker, com os 6 módulos
- U3 App mobile
- U4 Testes e2e e build Android

B) **Quatro unidades misturando camada e domínio:**
- U1 Plataforma: setup, Terraform e CI/CD
- U2 Backend de cadastro e acesso: `registration`, `consent`, `account`, `auth`
- U3 Backend de KYC e notificação: `kyc`, `notification` e o worker
- U4 App mobile

C) **Fatias verticais por épico**, em que cada unidade tem backend e app:
- U1 Plataforma
- U2 Cadastro e credenciais (CAD e CRED)
- U3 KYC e notificação (KYC e NOT)
- U4 Acesso (AUT)

X) Other (please describe after [Answer]: tag below)

[Answer]: C (resposta no chat, após a recomendação da opção B; o usuário escolheu fatias verticais)

## Question 2
Em que ordem as unidades passam pela Construction?

A) Plataforma primeiro, depois backend, depois app. A infraestrutura existe antes do código que roda nela.

B) Backend primeiro, rodando localmente, depois app, depois plataforma. O código de negócio vem antes, e a infraestrutura é feita por último, já sabendo o que precisa.

C) Backend primeiro, depois plataforma, depois app.

X) Other (please describe after [Answer]: tag below)

[Answer]: X/A adaptada às fatias verticais (resposta no chat "A"): U1 Plataforma, U2 Cadastro e credenciais, U3 KYC e notificação, U4 Acesso. A U2 entrega a validação de JWT e devolve tokens na criação da conta.

## Question 3
Como organizar o código no repositório?

A) **Monorepo com npm workspaces:**
- `apps/mobile`: app Expo
- `services/backend`: API e worker, com a mesma imagem
- `packages/shared`: validação de CPF, schemas e tipos compartilhados
- `infra/terraform`
- `.github/workflows`

B) **Um repositório por unidade:** app, backend e infraestrutura separados.

X) Other (please describe after [Answer]: tag below)

[Answer]: A: "Monorepo"

## Question 4
O app e o backend compartilham código de validação, como CPF, idade e schemas de entrada?

A) Sim, num pacote compartilhado (`packages/shared`). As mesmas regras valem nos dois lados, e os testes baseados em propriedades ficam num lugar só.

B) Não. Cada lado tem a própria implementação, e os testes garantem que as regras são iguais.

X) Other (please describe after [Answer]: tag below)

[Answer]: A: "Pode usar compartilhada"

## Question 5
Como o backend roda durante o desenvolvimento?

A) Localmente, com PostgreSQL em Docker Compose e adapters de mock para Didit, Cognito e Expo. O ambiente AWS é usado só para integração e e2e.

B) Sempre contra o ambiente AWS do workshop.

X) Other (please describe after [Answer]: tag below)

[Answer]: X: "Local, com configuração para bater contra a AWS". Backend local com PostgreSQL em Docker e mocks, e cada adapter (Didit, Cognito, Expo) pode ser trocado por configuração para usar os serviços reais na AWS.

## Decisões consolidadas

- **U1 Plataforma:**
  - setup do monorepo, com os esqueletos de backend e app, o `packages/shared`, as migrações, o Docker Compose e o build Android
  - Terraform
  - CI/CD
- **U2 Cadastro e credenciais:**
  - épicos CAD e CRED
  - módulos `registration`, `consent` e a parte de criação do `account`
  - no `auth`: `createIdentity`, emissão de tokens na criação da conta e middleware JWT
- **U3 KYC e notificação:**
  - épicos KYC e NOT
  - módulos `kyc` e `notification`
  - no `account`: máquina de estados, histórico e nova tentativa
  - outbox e worker
- **U4 Acesso:**
  - épico AUT
  - no `auth`: login, bloqueio progressivo, renovação e logout
  - retomada e tela inicial
- **Ordem:** U1, U2, U3, U4.
- **Repositório:** monorepo com npm workspaces (`apps/mobile`, `services/backend`, `packages/shared`, `infra/terraform`, `.github/workflows`).
- **Desenvolvimento local:** PostgreSQL em Docker Compose e adapters de mock, que podem ser trocados por configuração pelos serviços reais na AWS.
- **Teste e2e:** os itens E2E-01 a E2E-03 ficam na etapa Build and Test.

## Etapas de execução

- [x] 1. Definir as unidades conforme a Question 1, com responsabilidades e limites
- [x] 2. Documentar a organização do código (greenfield) conforme as Questions 3 e 4 em `unit-of-work.md`
- [x] 3. Gerar `aidlc-docs/inception/application-design/unit-of-work.md` com definição, responsabilidades, componentes, entidades de dados, itens técnicos e estimativa de cada unidade
- [x] 4. Gerar `aidlc-docs/inception/application-design/unit-of-work-dependency.md` com a matriz de dependências, os contratos entre unidades e a ordem da Question 2
- [x] 5. Gerar `aidlc-docs/inception/application-design/unit-of-work-story-map.md` ligando cada história e cada item técnico a uma unidade
- [x] 6. Validar os limites e as dependências: sem ciclos, e cada unidade testável sozinha conforme a Question 5
- [x] 7. Garantir que as 25 histórias e os 18 itens técnicos estão atribuídos a alguma unidade
- [x] 8. Avaliar a conformidade das extensões
