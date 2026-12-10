# Entidades de domínio: U4 Acesso
Segue a numeração da U3 (E13 foi a última). As entidades da U1, da U2 e da U3 não mudam, exceto o acréscimo no `IdentityProvider`.
---
## E14. Bloqueio de login (`login_lockouts`)
Uma linha por CPF que já errou a senha. O CPF **nunca** é gravado: a chave é um HMAC. Tabela mutável (contador), mas sem dado pessoal.
| Coluna | Tipo | Regra |
|---|---|---|
| `cpf_key` | `text` PK | `HMAC-SHA256(RATE_LIMIT_PEPPER, "login-lockout:" + cpf)` em hexadecimal (64 caracteres) |
| `consecutive_failures` | `integer` | 0 a 2 em repouso; chega a 3 só no instante em que o bloqueio começa e volta a 0 (R-LCK-03) |
| `level` | `integer` | 0 a 9 (R-LCK-02). 0 = sem histórico de bloqueio |
| `locked_until` | `timestamptz` null | Instante em que o login volta a ser aceito. Nulo ou no passado = sem bloqueio |
| `last_failure_at` | `timestamptz` null | Última tentativa reservada. Base do decaimento de 24 h (R-LCK-07) |
| `created_at`, `updated_at` | `timestamptz` | Auditoria técnica |
- **Restrições:** `level BETWEEN 0 AND 9` e `consecutive_failures BETWEEN 0 AND 3` (CHECK).
- **Concorrência:** toda leitura para reserva usa `SELECT ... FOR UPDATE` no registro (ou `INSERT ... ON CONFLICT DO UPDATE` equivalente), de modo que 1 a 4 tasks vejam o mesmo contador.
- **Retenção:** a rotina `LoginLockoutCleanupJob` (trava 2007) apaga as linhas sem bloqueio vigente e com `last_failure_at` anterior a 24 h. Linhas que ficam são só de CPFs com erros recentes.
- **Migração:** `004_login_lockouts`, aditiva e compatível com a versão anterior.
## E15. Sessão de login (conceito do provedor de identidade)
Não é tabela. Um par de tokens emitido por um login e a família de refresh tokens que a rotação gera.
| Campo | Regra |
|---|---|
| Access token | JWT RS256 do provedor, 15 minutos, `sub` = `account_id`. Validado por assinatura, emissor, audiência (`client_id`), uso (`token_use=access`) e validade em toda requisição (U2) |
| Refresh token | Texto opaco, 7 dias contados do login. Cada renovação o substitui por outro da mesma família |
| Família | Todos os refresh tokens que descendem de um mesmo login. Reuso de um token substituído revoga a família inteira (R-SSN-03) |
**Acréscimo ao `IdentityProvider`** (U2, `modules/auth/domain/identity.ts`):
```ts
interface IdentityProvider {
  // já existentes: createUser, deleteUser, authenticate, verifyAccessToken
  /** Troca o refresh token por um novo par. null se for inválido, vencido, revogado ou reusado (e então revoga a família). */
  refresh(refreshToken: string): Promise<SessionTokens | null>;
  /** Idempotente. Revoga o refresh token e a família dele. Token desconhecido conta como sucesso. */
  revoke(refreshToken: string): Promise<void>;
  /** Dono do refresh token, para o logout conferir que ele é da conta do JWT. null se desconhecido. */
  ownerOf(refreshToken: string): Promise<string | null>;
}
```
- O mock guarda `refreshTokens` com `username`, `familyId`, `expiresAt` e `replacedBy`. O Cognito usa rotação de refresh token e `RevokeToken` (o mecanismo exato é confirmado no NFR Design, como previsto em AUT-02).
- `ownerOf` no Cognito pode ser substituído por conferência indireta; a decisão fica no NFR Design. A regra de negócio é R-OUT-01: nunca revogar token de outra conta.
## E16. Conta (`accounts`), sem colunas novas
Lida por CPF (`findIdByCpf`) e por `account_id` (`full_name` para o primeiro nome). Nenhuma coluna nova.
## E17. Valores de API e de domínio
**Rotas novas:**
| Método e caminho | Acesso | Corpo | Resposta |
|---|---|---|---|
| `POST /v1/auth/sessions` | Pública, com limite de taxa e bloqueio | `{ cpf, password }` | `200 { accessToken, refreshToken, accessExpiresIn }` |
| `POST /v1/auth/sessions/refresh` | Pública, autenticada pelo refresh token | `{ refreshToken }` | `200 { accessToken, refreshToken, accessExpiresIn }` |
| `DELETE /v1/auth/sessions/current` | JWT | `{ refreshToken }` | `204` |
| `GET /v1/home` | JWT, só conta `APROVADA` | | `200 { firstName: string \| null }` |
**Códigos de erro novos** (`problem+json` com `code` estável):
| `code` | HTTP | Quando | Campos extras |
|---|---|---|---|
| `INVALID_CREDENTIALS` | 401 | CPF ou senha errados, ou CPF sem conta | |
| `LOGIN_LOCKED` | 429 | Login do CPF bloqueado | `retryAt` (ISO 8601, UTC) |
| `INVALID_REFRESH_TOKEN` | 401 | Refresh token inválido, vencido, revogado ou reusado | |
| `ACCOUNT_NOT_APPROVED` | 403 | `GET /v1/home` com conta que não é `APROVADA` | |
Os códigos já existentes (`VALIDATION_FAILED`, `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `UNAUTHORIZED`) continuam valendo.
**Funções puras de domínio (candidatas a PBT):**
- `lockDuration(level): Duration`: monotônica, limitada a 24 h, dobra do nível 1 ao 8 (R-LCK-02).
- `reserveAttempt(state, now): { decision: 'ALLOW' | 'LOCKED', state, retryAt? }`: aplica R-LCK-04 sem I/O.
- `settleSuccess(state)` e `releaseReservation(state, reservationOutcome)`: R-LCK-05 e R-LCK-06.
- `firstName(fullName): string | null`: R-HOM-01.
## Eventos e métricas
| Nome | Quando |
|---|---|
| `LoginSucceeded`, `LoginFailed`, `LoginLocked` | Resultado de cada login (sem CPF no log). `LoginLocked` marca o bloqueio aplicado |
| `RefreshReuseDetected` | Reuso de refresh token (R-SSN-03) |
| `LogoutRevokeFailed` | Falha da revogação no servidor |
Não há evento novo no outbox: a U4 não muda status de conta.
## Configuração nova da U4
| Variável | Padrão | Uso |
|---|---|---|
| `RATE_LIMIT_LOGIN_PER_IP_MINUTE` | 20 | R-LIM |
| `RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR` | 100 | R-LIM |
| `RATE_LIMIT_REFRESH_PER_IP_MINUTE` | 60 | R-LIM |
O pepper do bloqueio reaproveita `RATE_LIMIT_PEPPER` (U2), com o prefixo `login-lockout:` para o HMAC não coincidir com o de outros usos.
