# Entidades: U1 Plataforma

Decisões aplicadas, do `u1-plataforma-functional-design-plan.md`:

| Pergunta | Decisão |
|---|---|
| 1. Ambientes | B: `local` e `workshop`. Não há produção agora. |
| 2. Formato de erro | A: `instance` com o ID de correlação e um `code` estável |
| 3. Health check profundo | A: o ALB usa o `/health` simples. O `/health/deep` verifica só o PostgreSQL. |
| 4. Outbox | B: estados `PENDENTE`, `ENTREGUE` e `FALHOU`, com backoff. Os eventos entregues nunca são apagados. |
| 5. CPF e idade | A: CPF com ou sem máscara. Idade calculada pelo fuso `America/Sao_Paulo`. |
| 6. Sessão no app | A: renovação única e compartilhada ao receber 401 |

O "ambiente de testes" citado nos requisitos e nas histórias, por exemplo na consulta periódica de 30 segundos, é o ambiente `workshop`.

---

## E1. Configuração de ambiente (`AppConfig`)

| Campo | Tipo | Origem | Observação |
|---|---|---|---|
| `appEnv` | `'local' \| 'workshop'` | Variável `APP_ENV` | Valor ausente ou desconhecido impede a inicialização |
| `flags.kycMock` | boolean | SSM, ou `.env` local | Mock de KYC pelo último dígito do CPF |
| `flags.phoneCodeSimulated` | boolean | SSM, ou `.env` local | Código do celular simulado |
| `adapters.kyc` | `'mock' \| 'didit'` | SSM, ou `.env` local | Troca de adapter por configuração |
| `adapters.identity` | `'mock' \| 'cognito'` | SSM, ou `.env` local | |
| `adapters.push` | `'mock' \| 'expo'` | SSM, ou `.env` local | |
| `timings.*` | números | SSM, ou `.env` local | Intervalos da consulta periódica, do mock em análise, do prazo de nova tentativa e da expiração do rascunho |
| `secrets.*` | strings | Secrets Manager, ou `.env` local só no ambiente `local` | Nunca aparecem em log |

## E2. Erro de API (`ApiProblem`, RFC 9457)

| Campo | Tipo | Regra |
|---|---|---|
| `type` | string (URI) | `about:blank` ou uma URI de erro da API [definir na Code Generation] |
| `title` | string | Texto curto e genérico, sem detalhes internos |
| `status` | número | O mesmo código HTTP da resposta |
| `detail` | string | Mensagem segura para o usuário. Nunca traz stack trace, SQL ou caminho interno. |
| `instance` | string | ID de correlação da requisição, por exemplo `urn:request:<id>` |
| `code` | string | Código estável em maiúsculas, por exemplo `VALIDATION_FAILED`, `CPF_ALREADY_REGISTERED`, `LOCKED`, `RATE_LIMITED`, `INTERNAL_ERROR` |
| `retryAt` | string ISO, opcional | Só em `LOCKED` e `RATE_LIMITED` |
| `fields` | lista, opcional | Só em `VALIDATION_FAILED`: `{ field, code }`, sem repetir o valor enviado |

## E3. Evento do outbox (`OutboxEvent`)

| Campo | Tipo | Regra |
|---|---|---|
| `id` | UUID | Identificador do evento, usado na idempotência do consumidor |
| `type` | string | Por exemplo `AccountStatusChanged` |
| `payload` | JSON | **Sem dados pessoais**: só IDs e valores de status, porque o evento nunca é apagado |
| `status` | `'PENDENTE' \| 'ENTREGUE' \| 'FALHOU'` | Ver as regras de transição |
| `attempts` | inteiro maior ou igual a 0 | Incrementa a cada tentativa de entrega |
| `nextAttemptAt` | data e hora | Quando o evento pode ser tentado de novo |
| `lastError` | string, opcional | Código do erro, sem dados pessoais |
| `createdAt`, `deliveredAt` | data e hora | `deliveredAt` só existe em `ENTREGUE` |

## E4. Execução de rotina (`JobRun`)

| Campo | Tipo | Regra |
|---|---|---|
| `jobName` | string | `OutboxDispatcher`, `KycReconciliationJob`, `MockReviewResolverJob`, `DraftCleanupJob` |
| `lockKey` | inteiro ou string | Chave única por rotina |
| `startedAt`, `finishedAt` | data e hora | Para métricas e alarmes |
| `outcome` | `'OK' \| 'FALHOU' \| 'PULADA_SEM_TRAVA'` | `PULADA_SEM_TRAVA` quando a outra task já está executando |

## E5. Estado de saúde (`HealthStatus`)

| Endpoint | Resposta |
|---|---|
| `/health` | `200 { status: "ok" }` enquanto o processo aceitar requisições |
| `/health/deep` | `200 { status: "ok", checks: { postgres: "ok" } }`, ou `503 { status: "degraded", checks: { postgres: "fail" } }` |

## E6. Valores compartilhados (`packages/shared`)

| Valor | Representação canônica |
|---|---|
| `Cpf` | String com 11 dígitos, sem máscara |
| `BirthDate` | Data `AAAA-MM-DD`, sem horário |
| `MaskedCpf` | `***.***.***-NN`, com os 2 últimos dígitos, só para log |
