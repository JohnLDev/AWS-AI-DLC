# NFR Requirements Plan: U1 Plataforma

Já decidido e herdado de `requirements.md` e `tech-env.md`:

| Tema | Decisão |
|---|---|
| Stack | Node 26, TypeScript 6.0, Express, Jest, fast-check, zod, Expo SDK 58, Terraform, GitHub Actions |
| Infraestrutura | ECS Fargate (API com 2 a 4 tasks, worker com 2), RDS PostgreSQL Multi-AZ, `us-east-1` |
| Metas | 99,9% de disponibilidade, RTO de 1 h, RPO de 5 min |
| Conformidade | LGPD, OWASP ASVS nível 2, MASVS, e as extensões Security, Resiliency e PBT |
| Cobertura | 80% |

Este plano trata do que ainda falta para a U1: volume, desempenho e as bibliotecas da plataforma. Cada pergunta indica a opção que eu recomendo, mas a decisão é sua.

## Perguntas

## Question 1
Qual volume o sistema precisa suportar?

A) Só o workshop: dezenas de pessoas e menos de 10 requisições por segundo no pico. As 2 a 4 tasks bastam com folga.

B) O volume de um app real da Luby: informe cadastros por dia e pico de requisições por segundo.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque não há números de produção no `vision.md`. O auto scaling de 2 a 4 tasks já está definido.

[Answer]: A

## Question 2
Qual é a meta de tempo de resposta da API, sem contar o tempo das chamadas à Didit e ao Cognito?

A) p95 abaixo de 300 ms e p99 abaixo de 1 s

B) p95 abaixo de 500 ms e p99 abaixo de 2 s

X) Other (please describe after [Answer]: tag below)

**Recomendação:** B, porque é uma meta realista com o RDS Multi-AZ e as validações, e fácil de medir no workshop.

[Answer]: B

## Question 3
Como o backend acessa o PostgreSQL? A escolha define também a ferramenta de migrações.

A) `pg` (node-postgres) com o query builder **Kysely**, com consultas tipadas e parametrizadas, e migrações do próprio Kysely

B) **Prisma**, como ORM com migrações. Mais abstração e menos controle sobre travas como `FOR UPDATE SKIP LOCKED` e advisory locks.

C) **Drizzle**, como ORM leve com `drizzle-kit` para as migrações

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque o outbox, as travas das rotinas e o bloqueio por CPF precisam de SQL explícito. O Kysely mantém tipagem e parametrização sem esconder o SQL.

[Answer]: A

## Question 4
Qual biblioteca de log estruturado usar?

A) **pino**: JSON, rápido, com redação de campos sensíveis (`redact`)

B) **winston**

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque a redação nativa ajuda a cumprir a SECURITY-03 (nada de dados pessoais em log).

[Answer]: A

## Question 5
Qual biblioteca de resiliência usar (timeout, retentativa, circuit breaker)?

A) **cockatiel**: as três políticas combinadas, em TypeScript

B) **opossum**: circuit breaker, com timeout e retentativa feitos à parte

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque cobre as três políticas da RESILIENCY-10 numa única biblioteca tipada.

[Answer]: A

## Question 6
Onde guardar os contadores do rate limiting? Um contador em memória falha com 2 a 4 tasks, porque cada task conta separado.

A) **AWS WAF** no ALB, com regras por IP (rate-based), mais contadores no PostgreSQL para os limites por CPF e por celular

B) **ElastiCache (Redis)** para todos os contadores. É mais um serviço para operar e pagar.

C) **Só PostgreSQL** para todos os contadores, sem WAF

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O WAF barra abuso por IP antes de chegar às tasks, e o PostgreSQL, que já existe, cuida dos limites de negócio.

[Answer]: A

## Question 7
Como fazer o scan de vulnerabilidades e gerar o SBOM (SECURITY-10)?

A) **Trivy** no CI, para dependências npm e imagem Docker, com SBOM CycloneDX, mais **Dependabot** no GitHub

B) Só `npm audit` e Dependabot, com SBOM pelo `@cyclonedx/cyclonedx-npm`

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque o Trivy cobre também o sistema da imagem, que o `npm audit` não vê.

[Answer]: A

## Question 8
Qual imagem base usar no container do backend?

A) **Distroless Node 26** (`gcr.io/distroless/nodejs26`, se disponível), sem shell nem gerenciador de pacotes, com versão fixada por digest

B) **`node:26-alpine`**, com versão fixada por digest

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, por ter menor superfície de ataque (SECURITY-09). A disponibilidade da imagem para o Node 26 precisa ser confirmada na Code Generation, e a B fica como reserva.

[Answer]: A

## Question 9
Precisa de rastreamento distribuído (traces), além de logs e métricas?

A) Não por enquanto. Logs com ID de correlação e métricas no CloudWatch bastam, porque são só 2 serviços da mesma base de código (a RESILIENCY-05 dispensa traces fora de sistemas distribuídos).

B) Sim, com **OpenTelemetry** enviando para o **AWS X-Ray**

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, para caber no escopo do workshop. O ID de correlação já liga a API, o outbox e o worker.

[Answer]: A

## Question 10
Qual nível de acessibilidade o app precisa atender?

A) Básico obrigatório: todo elemento interativo com rótulo de acessibilidade, suporte a leitor de tela (VoiceOver e TalkBack), contraste adequado e textos que respeitam o tamanho de fonte do sistema

B) WCAG 2.2 nível AA completo, com verificação formal

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A no workshop, com WCAG 2.2 AA como meta para produção.

[Answer]: A

## Etapas de execução

- [x] 1. Ler o functional design da U1 e os NFRs de `requirements.md`
- [x] 2. Gerar `aidlc-docs/construction/u1-plataforma/nfr-requirements/nfr-requirements.md`: escalabilidade, desempenho, disponibilidade, segurança, confiabilidade, manutenibilidade e usabilidade, com metas mensuráveis
- [x] 3. Gerar `tech-stack-decisions.md`: bibliotecas e ferramentas com versão e justificativa, incluindo o framework de PBT (PBT-09)
- [x] 4. Avaliar a conformidade das extensões (Security, Resiliency, PBT)
