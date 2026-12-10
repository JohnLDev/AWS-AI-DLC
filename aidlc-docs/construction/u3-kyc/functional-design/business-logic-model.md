# Modelo de lógica de negócio: U3 KYC e notificação

Regras citadas como `R-xxx` estão em `business-rules.md`, e as entidades `E9` a `E13` em `domain-entities.md`.

## Componentes da unidade

| Componente | Responsabilidade |
|---|---|
| `kyc` (C4) | Sessões, webhook, consulta periódica, mock |
| `account` (C3) | Máquina de estados, histórico, `getMyAccount`, nova tentativa e o evento no outbox |
| `notification` (C6) | Token de push e envio pelo consumidor do outbox |
| Worker | `KycReconciliationJob` (trava 2004), `MockReviewResolverJob` (2005), `OutboxDispatcher` (U1) |
| App | Telas de KYC e de status, `didit-adapter` (M7), `push` (M8) |

## Portas (interfaces) novas

```ts
interface KycProvider {                      // adapters: DiditKycProvider, MockKycProvider
  createSession(input: { accountId: string }): Promise<{ providerSessionId: string; sessionToken: string; provider: 'didit' | 'mock' }>;
  getDecision(input: { providerSessionId: string; sdkFinished: boolean }): Promise<ProviderOutcome>;
}
interface WebhookVerifier {
  verify(input: { rawBody: Buffer; headers: Record<string, string>; now: Date }): Result<WebhookEnvelope, 'STALE_TIMESTAMP' | 'INVALID_SIGNATURE' | 'INVALID_BODY'>;
}
interface PushSender {                        // adapters: ExpoPushSender, MockPushSender
  send(input: { token: string; title: string; body: string; data: { type: 'ACCOUNT_STATUS' } }): Promise<'SENT' | 'DEVICE_NOT_REGISTERED'>;  // lança erro nas outras falhas
}
```

O `sdkFinished` existe para o `MockKycProvider` (R-MCK-02). O `DiditKycProvider` o ignora.

## Máquina de estados da conta

```mermaid
stateDiagram-v2
    [*] --> AGUARDANDO_VALIDACAO: cadastro (U2)
    AGUARDANDO_VALIDACAO --> EM_ANALISE: In Review
    AGUARDANDO_VALIDACAO --> APROVADA: Approved
    AGUARDANDO_VALIDACAO --> NEGADA: Declined
    EM_ANALISE --> APROVADA: Approved
    EM_ANALISE --> NEGADA: Declined
    NEGADA --> AGUARDANDO_VALIDACAO: nova tentativa
    APROVADA --> [*]
```

**Texto alternativo:** a conta nasce em `AGUARDANDO_VALIDACAO`. Dela vai para `EM_ANALISE`, `APROVADA` ou `NEGADA`. De `EM_ANALISE` vai para `APROVADA` ou `NEGADA`. De `NEGADA` volta a `AGUARDANDO_VALIDACAO` só pela nova tentativa. `APROVADA` não sai mais.

## Fluxos

### F-U3-1: iniciar a validação (KYC-01, KYC-02)

1. O app chama `POST /v1/kyc/sessions` (JWT). O corpo pode trazer `accountId` só para conferência.
2. O backend lê a conta do token. Se o `accountId` do corpo for diferente, `403 FORBIDDEN` (R-SES-03).
3. Limite de taxa: 5 por hora por conta (R-RL).
4. Lê a conta. Se não estiver `AGUARDANDO_VALIDACAO`, `409 KYC_NOT_ALLOWED` (R-SES-02).
5. Chama `KycProvider.createSession` (R-SES-04). A Didit falhando ou o breaker aberto leva a `503 PROVIDER_UNAVAILABLE` sem criar nada (R-SES-05).
6. Numa transação, com a conta bloqueada: marca a sessão ativa anterior como `SUBSTITUIDA` e insere a nova como `ABERTA`, com `attempt = kyc_retry_count` (R-SES-01).
7. Responde `201 { sessionToken, provider }`.
8. O app abre o SDK com o `sessionToken` (ou, com `provider: "mock"`, pula o SDK, R-APP-02).
9. Quando o SDK termina, o app chama `POST /v1/kyc/sessions/current/sdk-completions` (R-SES-07). O backend marca `SDK_CONCLUIDO` e `sdk_finished_at`. O resultado do SDK que o app mostra não é enviado como decisão (R-STS-05).
10. O app vai para a tela de espera (F-U3-8).

### F-U3-2: webhook da Didit (KYC-03)

Verificações na ordem da R-WHK-01 a 08, depois a decisão (F-U3-5).

```
Didit -> POST /v1/webhooks/didit
  1 limite de taxa (429)
  2 corpo bruto, até 1 MB (413)
  3 X-Timestamp dentro de 300 s (401)
  4 assinatura V2 sobre o JSON canônico, ou X-Signature sobre os bytes (401, alarme)
  5 schema do envelope (400)
  6 webhook_type e status -> ProviderOutcome (200 se ignorado)
  7 sessão pelo session_id e vendor_data conferido (200 com resultado registrado)
  8 event_id novo? (200 se repetido)
  9 aplica a decisão (F-U3-5) numa transação
  200
```

### F-U3-3: consulta periódica (KYC-04)

A cada `KYC_POLL_INTERVAL_SECONDS`, com o advisory lock 2004:

1. Seleciona até 50 sessões candidatas (R-REC-01 a 03).
2. Para cada uma: se passou do limite (R-REC-05 ou 06), marca `poll_stopped_at`, emite `KycResultOverdue` e segue para a próxima.
3. Chama `KycProvider.getDecision` (timeout, repetições e breaker).
4. Traduz para `ProviderOutcome`. `PENDING` só atualiza `last_polled_at`. `SESSION_ENDED` aplica a R-SES-09. `DECISION` segue para o F-U3-5 com origem `consulta_periodica` e `event_id = poll:{session_id}:{status}`.
5. Falha de uma sessão não interrompe as demais.

### F-U3-4: mock (FR-09, KYC-06)

- **Decisão inicial:** pelo F-U3-3 (com `ADAPTER_KYC=mock`) ou pelo webhook (com `FLAG_KYC_MOCK=true`). Em ambos, o F-U3-5 troca a decisão pela do CPF (R-DEC-02).
- **Saída de `EM_ANALISE`:** a `MockReviewResolverJob` (trava 2005) procura contas `EM_ANALISE` com a última transição de origem `mock` mais antiga que `KYC_MOCK_REVIEW_DELAY_SECONDS`, e aplica a decisão final do CPF (8 aprova, 9 nega) com origem `mock`.

### F-U3-5: aplicar a decisão (comum)

Numa transação, com `SELECT ... FOR UPDATE` na conta:

1. Se `ADAPTER_KYC=mock` ou `FLAG_KYC_MOCK=true`, troca a decisão pela do CPF e a origem por `mock` (R-DEC-02).
2. Grava o `event_id` em `kyc_processed_events`. Já existia: encerra com `NO_CHANGE`.
3. Confere a sessão (R-WHK-07).
4. Avalia a transição (R-STS). Mesmo status: `NO_CHANGE`. Transição proibida: `INVALID_TRANSITION`, com métrica e alarme.
5. Se permitida: atualiza `accounts.status` e `updated_at`, insere em `account_status_history` (origem, `event_id`, `occurred_at` do servidor), atualiza a sessão (R-DEC-03) e insere o evento `AccountStatusChanged` no outbox.
6. Atualiza o resultado do evento processado.

### F-U3-6: push (NOT-02)

1. O `OutboxDispatcher` da U1 entrega o `AccountStatusChanged` ao consumidor da `notification`, em ordem por conta.
2. Se a mudança não for de `EM_ANALISE` para `APROVADA` ou `NEGADA`, o consumidor termina sem enviar (R-PSH-05).
3. Busca o token da conta. Sem token: termina sem erro.
4. Chama `PushSender.send` com o texto fixo (R-PSH-06).
5. `DEVICE_NOT_REGISTERED`: apaga o token. Erro: relança, e o outbox repete com recuo (R-PSH-07).

### F-U3-7: nova tentativa (KYC-08)

1. O app chama `POST /v1/accounts/me/kyc-retries` (JWT).
2. Limite de taxa: 5 por hora por conta.
3. Numa transação, com a conta bloqueada: confere `NEGADA` (R-RTY-01), o limite (R-RTY-03) e o prazo (R-RTY-02), na ordem em que o erro mais específico aparece primeiro: `NOT_DECLINED`, `RETRY_LIMIT_REACHED`, `RETRY_TOO_EARLY`.
4. Soma 1 a `kyc_retry_count`, muda o status para `AGUARDANDO_VALIDACAO` (origem `nova_tentativa`), insere o histórico e o evento no outbox.
5. Responde `200` com o `AccountView`. O app segue para a tela de início (F-U3-1).

### F-U3-8: ver o status (KYC-05)

1. O app abre autenticado, volta ao primeiro plano ou toca no push e chama `GET /v1/accounts/me`.
2. O backend monta o `AccountView` (R-ACC-02 e 03).
3. O app navega pelo `nextStep`. Na espera, repete a chamada a cada 5 segundos por até 3 minutos (R-APP-03).

### F-U3-9: token de push (NOT-01)

- `PUT /v1/push-tokens/current`: valida o formato, e numa transação apaga o mesmo token de outra conta e grava (ou substitui) o da conta (R-PSH-01 e 02).
- `DELETE /v1/push-tokens/current`: apaga o token da conta (R-PSH-04).

## API REST `/v1` da U3

| Método e rota | Autenticação | Caso de uso | Histórias |
|---|---|---|---|
| `POST /v1/kyc/sessions` | JWT, 5 por hora por conta | `startSession` | KYC-01, KYC-02, KYC-08 |
| `POST /v1/kyc/sessions/current/sdk-completions` | JWT, 20 por hora por conta | `markSdkFinished` | KYC-02 |
| `POST /v1/webhooks/didit` | HMAC da Didit, 600 por minuto por origem | `handleWebhook` | KYC-03 |
| `GET /v1/accounts/me` | JWT | `getMyAccount` | KYC-05 |
| `POST /v1/accounts/me/kyc-retries` | JWT, 5 por hora por conta | `requestKycRetry` | KYC-08 |
| `PUT /v1/push-tokens/current` | JWT, 20 por hora por conta | `registerPushToken` | NOT-01 |
| `DELETE /v1/push-tokens/current` | JWT | `removePushToken` | NOT-01 (U4 chama no logout) |

As rotas com JWT usam o autenticador `jwt` da U2. A rota do webhook é pública por motivo documentado ("autenticada por HMAC da Didit") e a única que não passa pelo limite de 100 KB.

## Contratos principais

- **`POST /v1/kyc/sessions`:** corpo `{ accountId? }`. Resposta `201 { sessionToken, provider }`.
- **`POST /v1/kyc/sessions/current/sdk-completions`:** corpo `{ accountId?, sdkResult? }`, com `sdkResult` de até 32 caracteres e usado só em log. Resposta `204`.
- **`GET /v1/accounts/me`:** resposta `200 AccountView`.
- **`POST /v1/accounts/me/kyc-retries`:** corpo `{ accountId? }`. Resposta `200 AccountView`.
- **`PUT /v1/push-tokens/current`:** corpo `{ token, platform, accountId? }`. Resposta `204`.
- **`POST /v1/webhooks/didit`:** corpo da Didit. Resposta `200` com corpo vazio, ou o erro da U1.

## Cenários de borda

| Situação | Comportamento |
|---|---|
| O webhook chega antes do aviso de conclusão do SDK | A decisão é aplicada. O aviso depois devolve `204` sem efeito. |
| A pessoa toca "Validar identidade" duas vezes seguidas | Duas requisições: a segunda substitui a sessão da primeira. A Didit pode ter duas sessões, e só a última vale. |
| Webhook de uma sessão substituída chega com `Approved` | Resultado `SESSION_SUPERSEDED`, sem mudar a conta. |
| A Didit manda `Declined` e, dias depois, um analista aprova | `INVALID_TRANSITION` com alarme (R-STS-03). A conta continua `NEGADA`. |
| Conta `EM_ANALISE` e o app chama o início da validação | `409 KYC_NOT_ALLOWED`. O app deve ter navegado pelo `nextStep`. |
| Banco fora do ar no webhook | `500`, a Didit repete, e o evento não ficou gravado. |
| Conta nega e a rotina desiste depois de 24 h | `resultDelayed: true`. Validar de novo cria sessão sem gastar tentativa. |
| Token de push já era de outra conta | Passa para a conta nova (aparelho compartilhado). |
| Expo fora do ar | O status continua certo. O outbox repete. O app mostra o resultado na próxima abertura. |

## Observabilidade nova

Métricas no formato EMF da U1: `KycSessionStarted`, `KycProviderUnavailable`, `WebhookRejected` (alarme), `InvalidTransition` (alarme), `KycResultOverdue` (alarme), `PushFailed` e `RateLimited` (já existe). Os alarmes são definidos no NFR Design.
