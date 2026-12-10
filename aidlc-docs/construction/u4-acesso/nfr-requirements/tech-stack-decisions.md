# Decisões de stack: U4 Acesso
A U4 usa toda a stack da U1, da U2 e da U3. Não há dependência nova no backend nem no app, e o `package.json` de nenhum workspace muda. Na tabela abaixo estão só os itens da U4 que merecem registro.
| Item | Escolha | Versão | Onde | Motivo | Pergunta |
|---|---|---|---|---|---|
| Autenticação | `AdminInitiateAuth` (`ADMIN_USER_PASSWORD_AUTH`) | SDK já instalado | backend | Já usada na U2 (`authenticate`). O usuário do Cognito tem o `account_id` como nome. | Plano |
| Renovação | `GetTokensFromRefreshToken` do SDK do Cognito | SDK já instalado | backend | Exigida com a rotação ligada. O fluxo `REFRESH_TOKEN_AUTH` não funciona em app client com rotação. | 3 |
| Revogação | `RevokeToken` do SDK do Cognito | SDK já instalado | backend | Revoga o refresh token e serve para revogar a família no reuso | 3 |
| Rotação de refresh token | Recurso nativo do app client do Cognito, com tolerância de 10 s | | Cognito (U1b) | Recomendação de segurança do Cognito. A tolerância cobre repetição do app em rede ruim. | 3 |
| Famílias de refresh token | Tabela `refresh_token_families` no PostgreSQL, só com SHA-256 do token | | backend | Detecta o reuso e revoga a sessão inteira. O token nunca é gravado. | 3 |
| Estado do bloqueio | Tabela `login_lockouts` no PostgreSQL, com chave HMAC do CPF | | backend | Atomicidade com `SELECT ... FOR UPDATE`, sobrevive a reinício de tasks, sem armazenamento novo | Decisão 2 |
| HMAC do CPF | `node:crypto` (`createHmac`, SHA-256) | nativo | backend | Mesma técnica do limitador de taxa da U2, com o prefixo `login-lockout:` | Decisão 4 |
| Limite de taxa | `RateLimiter` da U2 (PostgreSQL) | U2 | backend | Reaproveitado para `login:ip`, `login-cpf-distinct:ip` e `refresh:ip` | 1 |
| Resiliência | `cockatiel` (política `cognitoPolicy` da U1) | já no monorepo | backend | Timeout de 5 s, até 2 repetições só para erro temporário e o mesmo breaker | 2 |
| Mock de identidade | `MockIdentityProvider` da U2, com rotação, família e reuso em memória | U2 | backend (testes e local) | Permite o fluxo completo e os testes de propriedades sem AWS | Decisão 3 |
| Tela de login e saída | Componentes comuns de `features/onboarding/ui.tsx` | U2 | app | Sem biblioteca de formulário nova | |
| Estado do app | TanStack Query e `SessionProvider` | U1 | app | `queryClient.clear()` e `signOut` no logout | |
| Tempo no app | Cliente HTTP da U1 (15 s) | U1 | app | Login com 15 s. A saída usa 5 s por chamada | 5 |
## Variáveis de ambiente novas
`RATE_LIMIT_LOGIN_PER_IP_MINUTE` (20), `RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR` (100) e `RATE_LIMIT_REFRESH_PER_IP_MINUTE` (60), validadas pelo zod do `loadConfig` da U1. Entram no `.env.example` com os valores padrão. O pepper do bloqueio reaproveita `RATE_LIMIT_PEPPER`, e a tolerância de 10 s da rotação é configuração do Cognito (U1b), não do backend.
## Consequências
- **Sem superfície nova de cadeia de suprimentos:** nenhuma dependência é adicionada (SECURITY-10).
- **Cognito dita parte do desenho:** a rotação exige `GetTokensFromRefreshToken` e desliga `REFRESH_TOKEN_AUTH`. O adapter do Cognito e o mock precisam ter o mesmo contrato (`refresh`, `revoke`, `ownerOf`) e os mesmos testes de contrato.
- **`ownerOf` no Cognito:** o logout precisa confirmar que o refresh token é da conta do JWT. Como o Cognito não devolve o dono de um refresh token, a conferência usa a tabela `refresh_token_families` (que liga o hash do token à conta). Token desconhecido ou de outra conta não é revogado, e a resposta continua `204`.
- **Duas tabelas novas** (`login_lockouts` e `refresh_token_families`) numa migração só (`004`), aditiva e compatível com a versão anterior. Sem dado pessoal em claro.
- **Pendência da U1b:** configurar o app client do Cognito (rotação, tolerância de 10 s, `REFRESH_TOKEN_AUTH` desligado, validades de 15 min e 7 dias) e conferir no Build and Test.
- **Janela de 15 minutos:** o access token continua válido depois do logout. É um risco aceito e registrado (U4-NFR-SEG-08).
