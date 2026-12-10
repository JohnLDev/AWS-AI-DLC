# Decisões de stack: U1 Plataforma

Na Code Generation, cada dependência fica fixada na versão estável atual pelo `package-lock.json`, sem faixas abertas em produção (SECURITY-10). Este documento registra a escolha de cada ferramenta e o motivo. As versões exatas das bibliotecas só são fixadas na Code Generation.

## Base

| Item | Escolha | Motivo | Origem |
|---|---|---|---|
| Runtime | Node.js 26 LTS | Active LTS até abril de 2029 | NFR-PLT-06 |
| Linguagem | TypeScript 6.0 | O ts-jest e o typescript-eslint ainda não suportam o 7.0 | NFR-PLT-06 |
| Gerenciador de pacotes | npm com workspaces | Monorepo | `tech-env.md`, Units Generation |
| Lint e formatação | ESLint com typescript-eslint e Prettier | Padrão do ecossistema | `tech-env.md` |

## Backend

| Item | Escolha | Motivo | Pergunta |
|---|---|---|---|
| Web | Express | Decisão do time | `tech-env.md` |
| Validação | zod | Schemas compartilhados com o app via `packages/shared` | `tech-env.md` |
| Acesso ao banco | `pg` (node-postgres) com **Kysely** | SQL explícito para o outbox (`FOR UPDATE SKIP LOCKED`), advisory locks e contadores atômicos, com consultas tipadas e parametrizadas | 3 |
| Migrações | Migrator do Kysely | Uma só ferramenta. As migrações são escritas em TypeScript e precisam ser compatíveis com a versão anterior. | 3 |
| Log | **pino** | JSON rápido, com ocultação nativa de campos (`redact`) para cumprir a SECURITY-03 | 4 |
| Resiliência | **cockatiel** | Timeout, retentativa com backoff e circuit breaker numa biblioteca tipada (RESILIENCY-10) | 5 |
| Rate limiting | **AWS WAF** no ALB, por IP, mais contadores no PostgreSQL por CPF e por celular | Funciona com 2 a 4 tasks sem um serviço de cache novo | 6 |
| JWT | Validação dos tokens do Cognito pelo JWKS público (biblioteca na Code Generation) | SECURITY-08 | Requisitos |

## Testes

| Item | Escolha | Motivo | Origem |
|---|---|---|---|
| Runner | Jest com ts-jest | Decisão do time | `tech-env.md` |
| HTTP | supertest | Testes de rota do Express | `tech-env.md` |
| Testes baseados em propriedades | **fast-check** | Integra com o Jest e tem geradores customizados, redução automática do contraexemplo e reprodução por seed | **PBT-09** |
| App | jest-expo com React Native Testing Library | Padrão do Expo | `tech-env.md` |
| Banco nos testes de integração | PostgreSQL do Docker Compose | Mesmo motor da produção | Units Generation, pergunta 5 |

## Container e infraestrutura

| Item | Escolha | Motivo | Pergunta |
|---|---|---|---|
| Imagem de runtime | `gcr.io/distroless/nodejs26-debian13:nonroot`, fixada por **digest** | Sem shell nem gerenciador de pacotes, e roda sem root. A disponibilidade da imagem para Node 26 está confirmada no [README do distroless](https://github.com/GoogleContainerTools/distroless/blob/main/nodejs/README.md). | 8 |
| Imagem de build | `node:26` fixada por digest, em build multi-stage | Compila TypeScript e instala dependências de produção | 8 |
| Reserva | `node:26-alpine` fixada por digest | Uso só se a distroless trouxer bloqueio | 8 |
| IaC | Terraform, com state em S3 e lock | Decisão do time | `tech-env.md` |
| CI/CD | GitHub Actions, com OIDC para a AWS (sem chave fixa) | Decisão do time | `tech-env.md` |
| Scan e SBOM | **Trivy** (dependências e imagem) com SBOM CycloneDX, mais **Dependabot** | Cobre também os pacotes da imagem | 7 |
| Observabilidade | CloudWatch (logs, métricas, dashboard, alarmes), sem traces | Dois serviços da mesma base, ligados pelo ID de correlação | 9 |

## App

| Item | Escolha | Origem |
|---|---|---|
| Base | Expo SDK 58 (React Native 0.88) com dev client | NFR-PLT-02 |
| Navegação | Expo Router | `tech-env.md` |
| Estado do servidor | TanStack Query | Application Design |
| Armazenamento seguro | `expo-secure-store` (Keychain e Keystore) | MASVS |
| Acessibilidade | Rótulos e papéis em todos os elementos interativos, VoiceOver e TalkBack | Pergunta 10 |

## Consequências a registrar

- **Health check do container:** a imagem distroless não tem shell nem `curl`. Por isso, a task do ECS não usa health check de container. A API é verificada pelo ALB (`/health`), e o worker é acompanhado pelo alarme de rotinas (R4.4).
- **Custo:** o WAF tem custo por regra e por requisição. É pequeno no volume do workshop, mas precisa constar no Infrastructure Design.
- **Migração do TypeScript:** a ida para o TypeScript 7 fica pendente até a versão 7.1, que deve trazer a API usada pelo ts-jest e pelo typescript-eslint.
