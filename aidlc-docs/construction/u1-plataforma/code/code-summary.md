# Resumo da geração de código: U1 Plataforma (escopo local)

**Data:** 2026-12-09
**Plano:** `aidlc-docs/construction/plans/u1-plataforma-code-generation-plan.md` (28 passos, todos concluídos)
**Fora do escopo:** Terraform, deploy blue/green e as 7 perguntas de infraestrutura (item U1b).

## Arquivos criados

### Raiz do monorepo
- `package.json` (npm workspaces e `overrides` de `react` 19.3.0), `package-lock.json`, `.nvmrc` (26.15.0), `tsconfig.base.json`
- `eslint.config.mjs`, `.prettierrc`, `.prettierignore`, `.editorconfig`, `.gitignore`, `.dockerignore`, `.env.example`
- `docker-compose.yml`: PostgreSQL 18.7, fixado por digest e exposto só em `127.0.0.1`
- `.trivyignore` (uma exceção registrada, ver "Desvios"), `README.md`

### `packages/shared`
- `src/cpf.ts`: normalização, validação (`INVALID_FORMAT`, `ALL_SAME_DIGITS`, `INVALID_CHECK_DIGIT`), formatação e máscara (R7)
- `src/age.ts`: maioridade no fuso `America/Sao_Paulo`, 29/02 em ano não bissexto e validação de data (R8)
- `src/testing.ts`: gerador de CPF válido com último dígito escolhido (R7.7)
- `tests/unit/` (exemplos) e `tests/property/` (fast-check, geradores reutilizáveis e oráculo de idade)

### `services/backend`
- `src/platform/config/`: schema do `AppConfig`, trava de ambiente e de mock (R1), leitura opcional de SSM e Secrets Manager
- `src/platform/observability/`: pino com ocultação de campos sensíveis, contexto de correlação e métricas em EMF
- `src/platform/http/`:
  - app Express com correlação, limite de corpo de 100 KB e erros RFC 9457 com `instance` e `code`
  - tratador global de erros
  - rotas fechadas por padrão
  - `/health` e `/health/deep`
- `src/platform/db/`:
  - pool `pg` com TLS verificado e `statement_timeout` de 2 s
  - Kysely e runner de migrações
  - teste de saúde com timeout de 500 ms
- `src/platform/resilience/`: políticas cockatiel com os valores do NFR Design (Didit 10 s com breaker após 10 falhas, Cognito e Expo 5 s com 2 retentativas)
- `src/platform/outbox/`:
  - escrita na transação, com bloqueio de dados pessoais no payload
  - máquina de estados com backoff de 5 s × 2ⁿ e jitter de ±20%, até 10 tentativas
  - dispatcher com `FOR UPDATE SKIP LOCKED` e ordem por agregado
- `src/platform/jobs/`: runner com advisory lock em conexão dedicada e timeout por rotina, e o agendador
- `src/entrypoints/`: `api.ts`, `worker.ts` e `bootstrap.ts` (inicialização F1, métrica de saúde a cada 60 s, encerramento controlado)
- `src/migrations/001_platform.ts`: tabelas `outbox_events` e `job_runs`
- `scripts/migrate.ts` e `scripts/outbox-reprocess.ts` (RB-06, com registro do operador)
- `Dockerfile`: multi-stage, runtime distroless `nonroot` fixado por digest, sem shell
- `tests/unit/`, `tests/property/` e `tests/integration/`

### `apps/mobile`
- Expo SDK 58 com Expo Router, dev client, `expo-secure-store`, TanStack Query e o plugin da Didit 4.16.2. `app.json` com `br.com.luby.kyc` e a permissão de câmera.
- `app/_layout.tsx` (ErrorBoundary, QueryProvider, SessionProvider) e `app/index.tsx` (rota inicial)
- `src/shared/`:
  - `api/client.ts`: problem+json, timeout de 15 s, renovação única compartilhada em 401 e sem renovação no login
  - `secure-store`: Keychain e Keystore com `WHEN_UNLOCKED_THIS_DEVICE_ONLY`
  - `session`, `query`, `errors/messages.ts` (mensagens pt-br por `code`)
  - telas `WelcomeScreen` e `GenericErrorScreen`, com `testID` e rótulos de acessibilidade
- `__tests__/` e `test-utils/`

### `.github`
- `workflows/pr.yml`, com dois jobs:
  - `quality`: prettier, lint, typecheck, testes com cobertura e integração com PostgreSQL
  - `security`: Trivy em `fs` e na imagem, e SBOM CycloneDX como artefato
  - todas as actions fixadas por SHA de commit
- `dependabot.yml` (npm, actions, Docker, Docker Compose) e `pull_request_template.md` (risco, nota de rollback, migração)

## Validação executada (2026-12-09, Node 26.15.0)

| Verificação | Resultado |
|---|---|
| `npm ci --ignore-scripts` em instalação limpa | OK |
| `prettier --check`, `eslint`, `typecheck` (3 workspaces) | OK |
| `packages/shared`: unitários e de propriedades | 47 de 47. Cobertura de linhas 98,75%. 8 rodadas extras com 1.000 casos e seeds diferentes, todas OK. |
| Backend: unitários e de propriedades | 55 de 55. Cobertura de linhas 98,71%. |
| Backend: integração com PostgreSQL 18.7 | 13 de 13 (migrações, outbox com 2 dispatchers concorrentes sem entrega dupla, ordem por agregado, trava com 2 runners, trava liberada na queda da conexão, timeout de rotina) |
| App: testes | 25 de 25. Cobertura de linhas 99,2%. |
| App: `tsc --noEmit` e `expo-doctor` | OK, 20 de 20 checks |
| API local: `/health`, `/health/deep`, erro 404 em problem+json | OK |
| Worker local: inicialização, métrica de saúde e encerramento | OK |
| Trava: `APP_ENV=production` | Processo recusado com `CONFIG_STARTUP_REFUSED` e exit 1 |
| Imagem Docker (arm64): build, `/health/deep` no contêiner, usuário `nonroot`, sem shell | OK |
| `actionlint` no workflow | Sem erros |
| Trivy `fs` (CRITICAL e HIGH com correção) | 0 vulnerabilidades |
| Trivy imagem | 0, depois da exceção registrada (ver "Desvios") |
| SBOM CycloneDX | Gerado: spec 1.7, 139 componentes |

**Validação de build adicional (pedido "Valide se o build funcionou"):**

| Build | Resultado |
|---|---|
| `packages/shared` e `services/backend` (`tsc`, do zero) | OK, com 32 arquivos JS no backend |
| Imagem Docker `linux/arm64`, sem cache | OK em 26 s, 213 MB. API (`/health` e `/health/deep`) e worker rodando. |
| Imagem Docker `linux/amd64`, sem cache | OK em 39 s, 202 MB. API e worker rodando com emulação. |
| App iOS: `expo prebuild`, `pod install` (DiditSDK 4.16.2) e `xcodebuild` Release para o simulador | `BUILD SUCCEEDED`, com o `DiditSDK.framework` embutido |
| App iOS no simulador (iPhone 15, iOS 17.2) | Abre na tela de boas-vindas. Ver o problema encontrado abaixo. |

**Não executado aqui:**
- o pipeline no GitHub (o repositório não tem remoto configurado)
- o build Android: a máquina só tem os JDKs 8 e 11, e o build exige o JDK 17 (ou o EAS Build)

## Desvios e decisões tomadas durante a geração

1. **Exceção no Trivy (`CVE-2026-136270`, libc6, HIGH).**
   - **Situação:** o Debian já publicou a correção, mas o digest mais recente da distroless em 2026-12-09 ainda não a inclui.
   - **Alternativa testada:** a imagem reserva `node:26-alpine` teve 22 vulnerabilidades HIGH.
   - **Decisão:** manter a distroless, atualizada para o digest mais recente, e registrar a exceção com revisão em 2026-12-23, conforme o NFR Design 3.3.
2. **Propriedade de CPF corrigida.**
   - **Achado:** o fast-check encontrou CPFs válidos que diferem em um só dígito da base (ex.: `22617338100` e `32617338100`). O algoritmo oficial transforma o resto 10 em dígito 0.
   - **Correção:** a propriedade passou a testar o que o algoritmo garante. Os contraexemplos viraram testes de regressão (PBT-10). O validador não mudou.
3. **Versões de ferramentas.**
   - **TypeScript:** fixado em 6.0.3, porque ts-jest 29.4.15 e typescript-eslint 8.75.0 exigem TypeScript abaixo de 7.
   - **Kysely:** a 0.29 exige importar `Migrator` de `kysely/migration`.
4. **React deduplicado.** O `overrides` de `react` em 19.3.0 evita uma segunda cópia (19.3.1) trazida por dependências, que quebrava os testes do app com "Invalid hook call".
5. **Trivy no CI.** A `trivy-action` está fixada pelo SHA de commit da v0.36.0 e o binário na v0.77.0, por causa do incidente de cadeia de suprimentos de março de 2026 ([GHSA-69fq-xp46-6x23](https://github.com/advisories/GHSA-69fq-xp46-6x23)).
6. **Adapters `real` por padrão.** Os adapters ficam em `real` quando não configurados (R1.4). Sem a U1b, os módulos das fatias U2 a U4 precisam de `ADAPTER_*=mock` explícito no `.env` local, como mostra o `.env.example`.

7. **App preso no carregamento (encontrado no build iOS).**
   - **Sintoma:** sem assinatura (`CODE_SIGNING_ALLOWED=NO`), o app não recebe o entitlement `application-identifier`. O Keychain responde com o erro -34018, e o `SessionProvider` ficava preso no indicador de carregamento.
   - **Correção no código:** em caso de falha do armazenamento seguro, o app segue sem sessão e sem rascunho, por falha fechada (SECURITY-15). Há um teste novo para esse caso.
   - **Correção no build:** o build do simulador passa a usar assinatura ad hoc (`CODE_SIGN_IDENTITY="-"`), e com ela o Keychain funciona. Em aparelho, a assinatura vem da conta Apple Developer.

## Conformidade das extensões

| Extensão | Situação |
|---|---|
| Security | Atendidas nesta unidade: SECURITY-03, 05, 08, 09, 10, 11, 12, 13, 14 e 15. SECURITY-01, 02, 06 e 07 dependem da infraestrutura (U1b). SECURITY-04 é N/A (sem HTML). |
| Resiliency | Atendidas nesta unidade: RESILIENCY-05 (logs e métricas), 06 (health checks), 10 (timeout, retentativa, breaker) e 03 (modelo de PR). Itens de infraestrutura (08, 09, 11, 12) dependem da U1b. |
| PBT | PBT-02 (ida e volta do CPF), 03 (invariantes), 04 (idempotência da normalização), 05 (oráculo de idade), 06 (máquina de estados do outbox), 07 (geradores de domínio), 08 (seed registrada, redução do contraexemplo ligada, PBT no CI), 09 (fast-check) e 10 (exemplos e regressões separados): conformes. |

Nenhuma regra está bloqueando nesta unidade. As regras que dependem da AWS estão pendentes no item U1b, aceito pelo usuário.
