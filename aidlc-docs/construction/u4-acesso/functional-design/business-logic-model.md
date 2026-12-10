# Modelo da lógica de negócio: U4 Acesso
Fluxos F-U4-1 a F-U4-5. As regras `R-xxx` estão em `business-rules.md` e as entidades `E14` a `E17` em `domain-entities.md`.
---
## F-U4-1. Login (AUT-01, AUT-04, AUT-05)
```mermaid
sequenceDiagram
    participant App
    participant API
    participant Lock as login_lockouts
    participant Acc as accounts
    participant IdP as Cognito ou mock
    App->>API: POST /v1/auth/sessions { cpf, password }
    API->>API: limite por IP (R-LIM)
    API->>API: valida o CPF (400 se inválido)
    API->>Lock: reserva a tentativa (R-LCK-04)
    alt bloqueado
        API-->>App: 429 LOGIN_LOCKED { retryAt }
    else liberado
        API->>Acc: findIdByCpf
        alt CPF com conta
            API->>IdP: authenticate(accountId, password)
        else CPF sem conta
            API->>IdP: authenticate(usuário fictício, password)
        end
        alt credencial aceita
            API->>Lock: zera falhas, nível e bloqueio
            API-->>App: 200 { accessToken, refreshToken, accessExpiresIn }
        else credencial recusada
            API-->>App: 401 INVALID_CREDENTIALS
        else provedor indisponível
            API->>Lock: devolve a reserva (R-LCK-06)
            API-->>App: 503 PROVIDER_UNAVAILABLE
        end
    end
    App->>API: GET /v1/accounts/me (rota inicial)
    API-->>App: nextStep
    App->>App: navega pelo nextStep (home, em análise, negada ou retomada)
```
Pseudocódigo da reserva e da liquidação (puro, sem I/O, em `domain/lockout.ts`):
```
reserveAttempt(state, now):
  if state.lockedUntil > now: return LOCKED(state.lockedUntil)          // não conta
  if state.lastFailureAt < now - 24h: state = zero
  state.failures += 1; state.lastFailureAt = now
  if state.failures == 3:
     state.level = min(state.level + 1, 9)
     state.lockedUntil = now + lockDuration(state.level)
     state.failures = 0
  return ALLOW(state)

onSuccess(state):   state = zero                       // R-LCK-05
onProviderDown(prev, reserved):  state = prev          // R-LCK-06 (estado antes da reserva)
onRejected(state):  state (mantém o que a reserva já gravou)
```
Pontos de atenção:
- A reserva e a conferência acontecem numa transação curta. **A chamada ao provedor nunca acontece com a transação aberta.**
- `onProviderDown` restaura o estado gravado antes da reserva, apenas se nenhuma outra reserva mudou o registro desde então (comparação por `updated_at`/versão); caso contrário, só subtrai a falha daquela reserva.
- Um CPF só aparece no corpo e na etapa 4. Nenhum log leva o CPF.
## F-U4-2. Renovação da sessão (AUT-02)
```mermaid
sequenceDiagram
    participant App
    participant API
    participant IdP as Cognito ou mock
    App->>API: qualquer rota com access token expirado
    API-->>App: 401
    App->>API: POST /v1/auth/sessions/refresh { refreshToken }
    API->>API: limite por IP (refresh:ip)
    API->>IdP: refresh(refreshToken)
    alt token válido e não usado
        IdP-->>API: novo par (o anterior fica substituído)
        API-->>App: 200 { accessToken, refreshToken, accessExpiresIn }
        App->>App: grava os tokens e repete a chamada original uma vez
    else inválido, vencido, revogado ou reusado
        IdP-->>API: null (e revoga a família se foi reuso)
        API-->>App: 401 INVALID_REFRESH_TOKEN
        App->>App: apaga a sessão e mostra o login com "Sua sessão expirou"
    end
```
O cliente HTTP da U1 já faz uma só renovação por vez (as chamadas simultâneas esperam a mesma) e repete a chamada original uma vez. A U4 só liga a rota do backend e a mensagem do login.
## F-U4-3. Logout (AUT-03)
```mermaid
sequenceDiagram
    participant App
    participant API
    participant IdP as Cognito ou mock
    App->>API: DELETE /v1/push-tokens/current (1 tentativa, 5 s)
    App->>API: DELETE /v1/auth/sessions/current { refreshToken } (1 tentativa, 5 s)
    API->>IdP: ownerOf(refreshToken) = conta do JWT?
    API->>IdP: revoke(refreshToken)
    API-->>App: 204
    App->>App: apaga tokens, cache da conta e senha em memória
    App->>App: vai para a tela de login
```
Falha em qualquer chamada não impede os passos seguintes nem a saída (R-OUT-02). Se a revogação falha, o refresh token expira sozinho em até 7 dias.
## F-U4-4. Tela inicial (AUT-06)
```mermaid
flowchart TD
    A[Abre /home] --> B[GET /v1/accounts/me]
    B -->|nextStep = HOME| C[GET /v1/home]
    B -->|outro nextStep| R[Redireciona para a rota do status]
    C -->|200 firstName| D[Bem-vinda, Ana]
    C -->|403 ACCOUNT_NOT_APPROVED| E[Refaz a consulta da conta e redireciona]
```
## F-U4-5. Retomada (AUT-04)
Sem fluxo novo. Depois do login, a rota inicial navega pelo `nextStep` da U3: conta `AGUARDANDO_VALIDACAO` cai em `/kyc/start` (ou `/kyc/waiting`), com a sessão do SDK interrompida substituída por uma nova ao tocar em "Validar identidade" (R-RET).
## Tratamento de erros
| Situação | Resposta |
|---|---|
| CPF inválido ou corpo fora do schema | `400 VALIDATION_FAILED` |
| Senha errada ou CPF sem conta | `401 INVALID_CREDENTIALS` (mesmo corpo e tempo equivalente) |
| Login bloqueado | `429 LOGIN_LOCKED` com `retryAt` |
| Limite por IP | `429 RATE_LIMITED` com `retryAt` |
| Provedor de identidade fora do ar | `503 PROVIDER_UNAVAILABLE` (não conta como erro de senha) |
| Refresh token ruim | `401 INVALID_REFRESH_TOKEN` |
| `GET /v1/home` sem ser aprovada | `403 ACCOUNT_NOT_APPROVED` |
| Qualquer rota com access token inválido | `401 UNAUTHORIZED` (U2) |
