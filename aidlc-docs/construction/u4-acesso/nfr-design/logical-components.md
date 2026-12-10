# Componentes lógicos: U4 Acesso
Os componentes LC-01 a LC-13 da U1, LC-U2-01 a LC-U2-10 da U2 e LC-U3-01 a LC-U3-15 da U3 continuam valendo. Abaixo estão só os componentes novos.
| ID | Componente | Onde roda | Função | Integra com |
|---|---|---|---|---|
| LC-U4-01 | Domínio do bloqueio (`lockout.ts`) | Funções puras no módulo `auth` | `lockDuration`, `reserveAttempt`, `settleSuccess` e `releaseReservation`. Alvo dos testes de propriedades | LC-U4-02 |
| LC-U4-02 | `LockoutRepository` | `auth` (RDS) | Reserva e liquidação em transações curtas com `SELECT ... FOR UPDATE` na tabela `login_lockouts` | RDS |
| LC-U4-03 | `LoginService` | `auth` | Limites por IP, validação, reserva, busca da conta por CPF, autenticação com ou sem conta, liquidação e piso de tempo | LC-U4-02, LC-U4-04, LC-U2-05, LC-U4-06 |
| LC-U4-04 | `SessionService` | `auth` | `issue`, `refresh` e `revoke` dos tokens, com famílias e detecção de reuso. Usado também pela criação de conta da U2 | LC-U4-05, LC-U2-05 |
| LC-U4-05 | `TokenFamilyRepository` | `auth` (RDS) | Tabela `refresh_token_families`, só com hash do token | RDS |
| LC-U4-06 | Piso de tempo (`minDuration`) | Biblioteca no backend | Espera até `LOGIN_FAILURE_MIN_MS` desde o início da requisição, com o relógio monotônico | LC-U4-03 |
| LC-U4-07 | Adapter `IdentityProvider` do Cognito (ampliado) | `auth` | `refresh` (`GetTokensFromRefreshToken`), `revoke` (`RevokeToken`) e o login com nome inexistente. Política e breaker da U2 | Cognito, `cockatiel` |
| LC-U4-08 | `MockIdentityProvider` (ampliado) | `auth` (local e testes) | Rotação, tolerância e reuso em memória, e scrypt contra hash fictício para usuário inexistente | Trava de mocks (U1) |
| LC-U4-09 | Rotas `auth` e `home` | `auth` e `account` | `POST /v1/auth/sessions`, `POST .../refresh`, `DELETE .../current` e `GET /v1/home`, com schemas estritos | LC-U4-03 e 04 |
| LC-U4-10 | `HomeService` | `account` | Primeiro nome da conta aprovada, `403` para as demais | RDS |
| LC-U4-11 | `AuthCleanupJob` | Worker | Limpa `login_lockouts` e `refresh_token_families` (trava 2007) | LC-06 (travas), RDS |
| LC-U4-12 | Métricas e registro de login | Biblioteca no backend | EMF de acesso e linhas de log com o prefixo da chave, amostradas | Logger e métricas da U1 e U3 |
| LC-U4-13 | `SignInScreen`, `SignOutButton` e `useSignOut` | App | Tela de login, botão de saída em todas as telas da pessoa conectada e a rotina de saída | `SessionProvider`, API |
| LC-U4-14 | `SignInPrefillProvider` | App (memória) | Repassa o CPF do cadastro ao login uma vez | LC-U4-13 |
## Fluxo do login
```mermaid
sequenceDiagram
    participant App
    participant API
    participant RL as rate_limit_counters
    participant LK as login_lockouts
    participant ACC as accounts
    participant IdP as Cognito ou mock
    participant TF as refresh_token_families
    App->>API: POST /v1/auth/sessions { cpf, password }
    API->>RL: login:ip e login-cpf-distinct:ip
    API->>LK: T1 reserva (FOR UPDATE, atualiza)
    alt bloqueado
        API-->>App: 429 LOGIN_LOCKED { retryAt }
    else liberado
        API->>ACC: busca account_id por CPF
        API->>IdP: authenticate (usuário real ou nome inexistente)
        alt aceito
            API->>LK: T2 zera o estado
            API->>TF: grava a família do refresh token
            API-->>App: 200 { tokens }
        else recusado
            API->>API: espera até o piso de 600 ms
            API-->>App: 401 INVALID_CREDENTIALS
        else indisponível
            API->>LK: T2 devolve a reserva
            API-->>App: 503 PROVIDER_UNAVAILABLE
        end
    end
```
### Text Alternative
```
App -> API: CPF e senha
API -> rate_limit_counters: limite por IP (429 se estourar)
API -> login_lockouts: T1, reserva atomica da tentativa (429 LOGIN_LOCKED se bloqueado)
API -> accounts: acha a conta pelo CPF
API -> Cognito: autentica (usuario real, ou nome inexistente para CPF sem conta)
Aceito: login_lockouts zera, refresh_token_families grava a familia, 200 com os tokens
Recusado: espera o piso de 600 ms, 401 INVALID_CREDENTIALS
Indisponivel: login_lockouts devolve a reserva, 503
```
## Fluxo da renovação e da revogação
```mermaid
sequenceDiagram
    participant App
    participant API
    participant TF as refresh_token_families
    participant IdP as Cognito ou mock
    App->>API: POST /v1/auth/sessions/refresh { refreshToken }
    API->>TF: busca pelo hash
    alt já substituído há mais de 12 s
        API->>IdP: RevokeToken do token vivo da família
        API->>TF: marca a família como revogada
        API-->>App: 401 INVALID_REFRESH_TOKEN (e alarme)
    else válido ou dentro da tolerância
        API->>IdP: GetTokensFromRefreshToken
        IdP-->>API: novo par
        API->>TF: marca o antigo como substituído e grava o hash do novo
        API-->>App: 200 { tokens }
    end
    App->>API: DELETE /v1/auth/sessions/current { refreshToken } (JWT)
    API->>TF: dono do hash = conta do JWT?
    API->>IdP: RevokeToken (só se for dono)
    API-->>App: 204
```
### Text Alternative
```
Renovar: API acha o hash na tabela. Substituido ha mais de 12 s = reuso: revoga a familia no Cognito, marca revogada, 401 e alarme.
Senao: Cognito renova, a tabela marca o antigo como substituido e grava o hash do novo, 200.
Sair: API confere que o dono do hash e a conta do JWT, revoga no Cognito, 204 sempre.
```
