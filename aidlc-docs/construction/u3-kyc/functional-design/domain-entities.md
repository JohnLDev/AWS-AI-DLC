# Entidades: U3 KYC e notificação

Decisões de `u3-kyc-functional-design-plan.md` (16 respostas) e de `u3-kyc-functional-design-clarification-questions.md` (esclarecimentos 1 B, 2 A e 3 A).

Convenções (as mesmas da U2):
- Os identificadores são UUID, exceto os da Didit, que são guardados como texto.
- As datas e horas ficam em UTC, no tipo `timestamptz`.
- O CPF fica na forma canônica, com 11 dígitos.
- Nenhuma tabela da U3 guarda imagem, aviso de recusa nem o objeto `decision` da Didit (resposta 16 A).

Esta unidade cria a migração `003_kyc.ts`, aditiva e compatível com a versão anterior.

---

## E5. Conta (`accounts`), sem colunas novas

A U3 usa as colunas que a U2 já criou:

| Campo | Uso na U3 |
|---|---|
| `status` | Máquina de estados do KYC (regras em `business-rules.md`, R-STS) |
| `kyc_retry_count` | Novas tentativas já iniciadas, de 0 a 3. Sobe quando a nova tentativa começa (R-RTY-04). |
| `updated_at` | Atualizado a cada mudança de status |

**Data da última negação:** não vira coluna. Sai do histórico (E6): é o `occurred_at` mais recente com `to_status = NEGADA`. Assim há uma só fonte de verdade, e a consulta usa o índice `(account_id, occurred_at)` que já existe.

## E6. Histórico de status (`account_status_history`), sem colunas novas

A U3 passa a usar todas as origens do `CHECK` já criado: `webhook`, `consulta_periodica`, `mock` e `nova_tentativa`. O `event_id` recebe:
- o `event_id` da Didit, no webhook
- `poll:{session_id}:{status}`, na consulta periódica
- `mock:{session_id}:{decisão}`, no mock e no `MockReviewResolverJob`
- nulo na nova tentativa

Continua imutável (gatilhos da U2).

---

## E9. Sessão de KYC (`kyc_sessions`)

Uma linha por sessão criada. A conta tem no máximo **uma sessão ativa** (R-SES-01).

| Campo | Tipo | Regra |
|---|---|---|
| `id` | UUID | |
| `account_id` | UUID | Dona da sessão. Vem sempre do token, nunca do corpo. |
| `provider` | `didit` ou `mock` | `mock` quando `ADAPTER_KYC=mock` |
| `provider_session_id` | texto | `session_id` da Didit. No mock, `mock-{uuid}`. Único junto com `provider`. |
| `status` | ver abaixo | Estado da sessão |
| `provider_status` | texto, opcional | Último status da Didit visto (`Approved`, `In Review`, `Abandoned` e assim por diante). Para diagnóstico. |
| `attempt` | inteiro | Valor de `kyc_retry_count` quando a sessão foi criada (0 é a primeira tentativa) |
| `created_at` | data e hora | |
| `sdk_finished_at` | data e hora, opcional | Quando o app avisou que o SDK terminou (KYC-02) |
| `in_review_at` | data e hora, opcional | Quando a conta entrou em `EM_ANALISE` por esta sessão |
| `last_polled_at` | data e hora, opcional | Última consulta à Didit |
| `resolved_at` | data e hora, opcional | Decisão final aplicada, ou sessão encerrada |
| `poll_stopped_at` | data e hora, opcional | A consulta desistiu (24 h sem resultado, R-REC-05) |

**Status da sessão** (`status`):

| Valor | Significado | Consultada pela rotina? |
|---|---|---|
| `ABERTA` | Criada. O aviso de conclusão do SDK ainda não chegou. | Sim, depois de 15 minutos da criação |
| `SDK_CONCLUIDO` | O app avisou que o SDK terminou. | Sim, depois do atraso mínimo da configuração |
| `EM_ANALISE` | A Didit mandou `In Review`. A conta está em `EM_ANALISE`. | Sim, até o limite de 7 dias |
| `RESOLVIDA` | A decisão final (`APPROVED` ou `DECLINED`) foi aplicada. | Não |
| `ENCERRADA` | A Didit informou `Abandoned` ou `Expired`. A conta continua `AGUARDANDO_VALIDACAO`. | Não |
| `SUBSTITUIDA` | O usuário iniciou outra sessão. Eventos desta sessão são registrados e ignorados. | Não |

**Índice único parcial:** `(account_id)` onde `status IN ('ABERTA','SDK_CONCLUIDO','EM_ANALISE')`. É o que garante uma sessão ativa por conta, mesmo com duas requisições simultâneas.

## E10. Evento processado (`kyc_processed_events`)

Garante a idempotência (R-WHK-08) e deixa o registro dos eventos que não mudaram nada.

| Campo | Tipo | Regra |
|---|---|---|
| `event_id` | texto, chave | `event_id` da Didit, ou o identificador sintético da consulta e do mock (ver E6) |
| `session_id` | UUID, opcional | Sessão local, quando foi encontrada |
| `source` | `webhook`, `consulta_periodica` ou `mock` | |
| `provider_status` | texto | Status da Didit, ou a decisão do mock |
| `outcome` | ver abaixo | O que o processamento fez |
| `received_at` | data e hora | |

**Resultados** (`outcome`): `APPLIED`, `NO_CHANGE`, `SESSION_ENDED`, `SESSION_UNKNOWN`, `SESSION_SUPERSEDED`, `VENDOR_MISMATCH`, `INVALID_TRANSITION`, `IGNORED_STATUS`.

Não guarda o corpo do webhook. A limpeza do worker apaga linhas com mais de 90 dias.

## E11. Token de push (`push_tokens`)

| Campo | Tipo | Regra |
|---|---|---|
| `account_id` | UUID, chave | Um token por conta (esclarecimento 3 A) |
| `token` | texto, **único** | Um token pertence a uma conta só (R-PSH-02) |
| `platform` | `ios` ou `android` | |
| `created_at`, `updated_at` | data e hora | |

O token do Expo identifica um aparelho e um app. Ele é dado pessoal indireto: não vai para logs (aparece mascarado) nem para o outbox.

## E12. Evento de outbox `AccountStatusChanged`

Gravado na mesma transação da mudança de status, com `aggregateId = accountId` (entrega em ordem por conta, regra R5.7 da U1).

```json
{ "accountId": "<uuid>", "from": "EM_ANALISE", "to": "APROVADA" }
```

Não leva CPF, nome, token nem o motivo da decisão (o guarda `assertNoPersonalData` da U1 recusaria). O consumidor busca o token de push pelo `accountId`.

---

## E13. Valores de API e de domínio

**`KycDecision`:** `APPROVED`, `IN_REVIEW`, `DECLINED`. No mock e na consulta, existe ainda o resultado `PENDING` (sem decisão ainda).

**`ProviderOutcome`:** o que o adapter devolve depois de traduzir o status da Didit (R-WHK-05).
- `{ kind: 'DECISION', decision: KycDecision }`
- `{ kind: 'SESSION_ENDED' }` (`Abandoned` e `Expired`)
- `{ kind: 'PENDING' }` (`Not Started` e `In Progress`)
- `{ kind: 'IGNORED' }` (`Resubmitted`, `Kyc Expired`, `Awaiting User` e valores desconhecidos)

**`NextStep`**, devolvido pela conta (estende o tipo de `component-methods.md`):

| Valor | Quando |
|---|---|
| `START_KYC` | Conta `AGUARDANDO_VALIDACAO`, sem sessão com o SDK concluído |
| `WAIT_RESULT` | Conta `AGUARDANDO_VALIDACAO`, com o SDK concluído e sem resultado |
| `IN_REVIEW` | Conta `EM_ANALISE` |
| `HOME` | Conta `APROVADA` |
| `DECLINED_RETRY_LATER` | Conta `NEGADA`, antes do prazo, com tentativas sobrando |
| `DECLINED_CAN_RETRY` | Conta `NEGADA`, prazo vencido, com tentativas sobrando (novo valor) |
| `DECLINED_FINAL` | Conta `NEGADA` com as 3 novas tentativas usadas |

**`AccountView`** (`GET /v1/accounts/me`):

```ts
{
  accountId: string;
  status: 'AGUARDANDO_VALIDACAO' | 'EM_ANALISE' | 'APROVADA' | 'NEGADA';
  nextStep: NextStep;
  retryAvailableAt?: string;   // só em DECLINED_RETRY_LATER
  retriesLeft: number;         // 3 menos kyc_retry_count
  resultDelayed: boolean;      // true quando a consulta desistiu (R-REC-05)
}
```

Não inclui nome, CPF nem dados de contato.

**`KycSessionStarted`** (`POST /v1/kyc/sessions`): `{ sessionToken: string; provider: 'didit' | 'mock' }`. O `provider_session_id` não vai ao app.

**`WebhookEnvelope`**, o que o backend lê do webhook da Didit (os outros campos são ignorados):

```ts
{ webhook_type: string; event_id: string; session_id: string; status: string;
  vendor_data?: string; timestamp?: number; created_at?: number }
```

---

## Configuração nova da U3

Todas lidas na inicialização, com valores padrão de produção e ajustes para `local` e `workshop`.

| Variável | Padrão | Observação |
|---|---|---|
| `ADAPTER_KYC`, `FLAG_KYC_MOCK` | `real`, `false` | Já existem. Entram na trava de mocks da U1. |
| `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET`, `DIDIT_WORKFLOW_ID` | sem padrão | Obrigatórias com `ADAPTER_KYC=real`. O segredo tem 32 caracteres ou mais. Nunca vão ao app. |
| `DIDIT_BASE_URL` | `https://verification.didit.me` | Só para testes com servidor simulado |
| `KYC_POLL_INTERVAL_SECONDS` | 300 (30 no ambiente de testes) | Intervalo da `KycReconciliationJob` |
| `KYC_POLL_MIN_AGE_SECONDS` | 600 (30 no ambiente de testes) | Atraso depois do aviso de conclusão do SDK |
| `KYC_POLL_UNFINISHED_AFTER_SECONDS` | 900 | Sessão sem aviso de conclusão, depois da criação (R-REC-02) |
| `KYC_POLL_GIVE_UP_HOURS` | 24 | R-REC-05 |
| `KYC_REVIEW_POLL_LIMIT_HOURS` | 168 | Limite para sessões em `EM_ANALISE` (R-REC-06) |
| `KYC_MOCK_REVIEW_DELAY_SECONDS` | 60 | Tempo em `EM_ANALISE` no mock (FR-09) |
| `KYC_MOCK_RESOLVER_INTERVAL_SECONDS` | 15 | Intervalo do `MockReviewResolverJob` |
| `KYC_RETRY_WAIT_MONTHS` | 3 | R-RTY-02 |
| `KYC_RETRY_WAIT_SECONDS` | vazio | Se preenchido, vale no lugar dos meses. **Só aceito em `local` e `workshop`.** |
| `KYC_MAX_RETRIES` | 3 | R-RTY-03 |
| `EXPO_ACCESS_TOKEN` | vazio | Opcional. É segredo, vai para o Secrets Manager na U1b. |
| `RATE_LIMIT_KYC_SESSION_PER_ACCOUNT_HOUR`, `RATE_LIMIT_KYC_SDK_DONE_PER_ACCOUNT_HOUR`, `RATE_LIMIT_PUSH_TOKEN_PER_ACCOUNT_HOUR`, `RATE_LIMIT_KYC_RETRY_PER_ACCOUNT_HOUR` | 5, 20, 20, 5 | |
| `RATE_LIMIT_WEBHOOK_PER_ORIGIN_MINUTE` | 600 | |
