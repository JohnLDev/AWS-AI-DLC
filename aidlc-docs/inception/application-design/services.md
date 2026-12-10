# Serviços e orquestração

Os serviços de aplicação coordenam os casos de uso de mais de um módulo. Cada um é dono de uma transação ou de uma sequência de passos com compensação.

## S1. `AccountCreationService` (API)

**Entrada:** token do rascunho, senha e aceites (tipo, versão e horário).
**Histórias:** CRED-01, CRED-03, CRED-04.

Passos:
1. `registration.getCompletedDraft`. Se o rascunho estiver incompleto, a criação para e responde 409.
2. `account.existsByCpf`. Se o CPF já tiver conta, a criação para e responde 409 com orientação para o login.
3. `auth.createIdentity(cpf, password)` no Cognito. A senha vale só nesta chamada e nunca é gravada.
4. Uma transação no PostgreSQL faz quatro coisas:
   - `account.createAccount`, com status `AGUARDANDO_VALIDACAO`
   - histórico com origem `cadastro`
   - `consent.recordAcceptances`
   - remoção do rascunho
5. Se o passo 4 falhar, `auth.deleteIdentity` faz a compensação e a pessoa recebe um erro genérico para tentar de novo.

A unicidade do CPF tem garantia final na restrição única do banco. A compensação no Cognito evita usuário órfão. Os detalhes de concorrência ficam para o Functional Design.

## S2. `KycFlowService` (API)

**Histórias:** KYC-01, KYC-02.

- **Início:** o `kyc.startSession` cria a sessão no `KycProvider` (Didit ou mock), grava a sessão e devolve o `session_token`. Ele só aceita contas em `AGUARDANDO_VALIDACAO`.
- **Fim do SDK:** o `kyc.markSdkFinished` registra o horário. Esse horário só serve para a consulta periódica e não muda o status.

## S3. `KycDecisionService` (API e worker)

**Histórias:** KYC-03, KYC-04, KYC-06.

Origens da decisão:
- **Webhook (API):** `WebhookVerifier`, depois `ProcessedEventRepository.tryInsert` para idempotência, depois a decisão.
- **Consulta periódica (worker):** `KycProvider.getDecision`.
- **Mock (API e worker):** com o sinalizador ativo, o último dígito do CPF substitui a decisão da Didit. A saída de `EM_ANALISE` acontece depois de 1 minuto.

Todas as origens terminam em `account.applyKycDecision`. Esse caso de uso abre uma transação que valida a transição, atualiza o status, grava o histórico e grava o `AccountStatusChanged` no outbox.

## S4. `AccessService` (API)

**Histórias:** AUT-01, AUT-02, AUT-04, AUT-05.

Passos do login:
1. `LockoutRepository.get(hash do CPF)`. Se estiver bloqueado, responde `LOCKED` com `retryAt`, sem chamar o Cognito.
2. `IdentityProvider.authenticate`.
3. Se falhar, `recordFailure`. Se der certo, `reset` e depois `account.getMyAccount` para calcular o `nextStep`.

A resposta para "CPF sem conta" é igual à de "senha errada", inclusive o bloqueio por CPF.

## S5. `NotificationDispatch` (worker)

**Histórias:** NOT-02.

- O `OutboxDispatcher` lê eventos pendentes em lote, com trava para que as 2 tasks não peguem o mesmo evento.
- O `notification.handleAccountStatusChanged` só envia push quando `from = EM_ANALISE`.
- Falhas do Expo levam a nova tentativa com backoff até um limite [definir no NFR Design]. Depois disso, o evento fica marcado como falho e gera alarme. A falha nunca desfaz o status.

## S6. Rotinas do worker

| Rotina | Intervalo | Trava | Histórias |
|---|---|---|---|
| `OutboxDispatcher` | Contínua, por lotes [definir no NFR Design] | Trava por evento | NOT-02 |
| `KycReconciliationJob` | 30 s nos testes, 5 min em produção | Trava única da rotina | KYC-04 |
| `MockReviewResolverJob` | Por exemplo a cada 15 s, só com mock ativo | Trava única da rotina | KYC-06 |
| `DraftCleanupJob` | [definir no Functional Design] | Trava única da rotina | CAD-05 |

---

## Fluxos ponta a ponta

### Cadastro até a conta

```mermaid
sequenceDiagram
    participant App
    participant API
    participant Cognito
    participant DB as PostgreSQL
    App->>API: POST /v1/registration-drafts
    API->>DB: cria rascunho
    API-->>App: draftToken
    App->>API: PUT personal-data, address, phone-codes, phone-verifications
    API->>DB: atualiza rascunho
    App->>API: POST /v1/accounts (senha, aceites)
    API->>Cognito: createUser
    API->>DB: transação: conta, histórico, aceites, apaga rascunho
    API-->>App: conta criada, próximo passo START_KYC
```

### Validação de identidade até o push

```mermaid
sequenceDiagram
    participant App
    participant API
    participant Didit
    participant DB as PostgreSQL
    participant Worker
    participant Expo as Expo Push
    App->>API: POST /v1/kyc/sessions
    API->>Didit: cria sessão
    API-->>App: session_token
    App->>Didit: SDK (documento e selfie)
    App->>API: POST sdk-completions
    Didit->>API: webhook (HMAC)
    API->>DB: transação: status, histórico, outbox
    Worker->>DB: lê outbox
    Worker->>Expo: push sem dados pessoais
    Worker->>Didit: consulta sessões paradas (reserva)
```

### Text Alternative

```
Cadastro: App cria rascunho -> preenche dados, endereço e celular -> envia senha e aceites
-> API cria usuário no Cognito -> transação grava conta, histórico e aceites e apaga o rascunho.

KYC: App pede sessão -> API cria na Didit e devolve o token -> App roda o SDK -> avisa a API
-> Didit envia webhook -> API valida HMAC e grava status, histórico e outbox na mesma transação
-> Worker entrega o evento e envia o push. Em paralelo, o worker consulta a Didit para sessões paradas.
```
