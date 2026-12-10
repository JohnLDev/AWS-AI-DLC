# Resumo do código: U4 Acesso
Histórias: AUT-01 a AUT-06. Plano: `aidlc-docs/construction/plans/u4-acesso-code-generation-plan.md` (28 passos).
## Arquivos criados e alterados
### `services/backend`
| Caminho | Conteúdo |
|---|---|
| `src/migrations/004_auth_sessions.ts` | `login_lockouts` (chave HMAC do CPF, CHECKs) e `refresh_token_families` (hash do token, família, conta, datas) com os índices |
| `src/platform/config/{schema,auth,index}.ts` | `RATE_LIMIT_LOGIN_*`, `RATE_LIMIT_REFRESH_PER_IP_MINUTE`, `LOGIN_FAILURE_MIN_MS` e `AppConfig.auth` |
| `src/platform/observability/{logger,auth-metrics}.ts` | Redação de `cpfKey` e `tokenHash`, e as métricas de acesso |
| `src/platform/timing/min-duration.ts` | Piso de tempo com relógio monotônico e espera injetáveis |
| `src/modules/auth/domain/{lockout,cpf-key,identity}.ts` | Escada e reserva do bloqueio (funções puras), chave do CPF, hash do token e a porta com `refresh` e `revoke` |
| `src/modules/auth/application/{login-service,session-service,ports}.ts` | Login (limites, reserva, nome inexistente, piso), sessão (emissão, renovação com reuso, revogação) e as portas |
| `src/modules/auth/adapters/external/{mock,cognito}-identity-provider.ts` | Rotação com tolerância e revogação no mock, `GetTokensFromRefreshToken` e `RevokeToken` no Cognito |
| `src/modules/auth/adapters/persistence/{pg-lockout,pg-token-family}.ts` | Reserva com `SELECT ... FOR UPDATE` e famílias de tokens |
| `src/modules/auth/adapters/http/routes.ts`, `modules/account/adapters/http/home-routes.ts` | `POST /v1/auth/sessions`, `POST .../refresh`, `DELETE .../current` e `GET /v1/home` |
| `src/modules/account/{domain/first-name,application/home-service}.ts` | Primeiro nome e a regra da conta aprovada |
| `src/modules/auth/jobs/auth-cleanup.ts` | `AuthCleanupJob` (trava 2007) |
| `src/composition/auth.ts`, `api.ts`, `worker.ts`; `services/account-creation-service.ts` | Montagem, e a criação de conta da U2 passa a registrar a família do refresh token |
### `apps/mobile`
| Caminho | Conteúdo |
|---|---|
| `src/features/auth/` | Cliente da API, `SignInPrefillProvider` (CPF só em memória), mensagens, `SignInScreen`, `useSignOut` e `SignOutButton` |
| `src/shared/session/SessionProvider.tsx`, `shared/api/ApiProvider.tsx`, `app/index.tsx`, `features/kyc/AccountGate.tsx` | Motivo de sessão vencida (`expiredReason`), `getRefreshToken` e o redirecionamento ao login com o aviso |
| `src/features/kyc/screens/*`, `features/onboarding/ui.tsx` | Botão "Sair" nas telas da pessoa conectada (`headerAction`) e a tela inicial com o primeiro nome |
### Testes e e2e
- Backend: contrato do Cognito com SDK falso e domínio, casos de uso com HTTP (46), propriedades (escada, reserva contra um modelo, reservas concorrentes, rotação e reuso contra um modelo, igualdade das respostas, primeiro nome) e integração com PostgreSQL (2 tasks, 10 tentativas paralelas).
- App: login por `nextStep`, erros por `code`, bloqueio, sessão vencida, saída com e sem rede, tela inicial e repasse do CPF.
- Appium: `e2e/native/specs/auth.e2e.ts` (escrito e conferido por typecheck; não executado).
## Diferenças em relação ao design (registradas)
- **`ownerOf` saiu da porta `IdentityProvider`:** o dono do refresh token vem da tabela de famílias (já previsto no NFR Design). `refresh` devolve o novo refresh token como opcional.
- **Revogação no reuso e no logout:** o código revoga no Cognito o refresh token **apresentado** (`RevokeToken`), e não "o último token vivo", porque só o hash dos outros tokens é guardado. Isso depende de o Cognito revogar a sessão de tokens inteira. A família é revogada localmente de qualquer forma. A conferência é o cenário RT-20 do Build and Test.
- **Decaimento de 24 h:** contado do fim do último bloqueio (ou da última falha, se não houve bloqueio), e não da última falha. Sem isso, um bloqueio de 24 h zeraria o nível no instante em que acaba.
- **Cognito já detecta reuso:** a API traz `RefreshTokenReuseException`, tratada como token recusado. O controle próprio continua necessário para revogar a família e emitir o alarme.
- **Validação antes do limite:** a rota valida o corpo (CPF e senha) antes do limite por IP, porque não faz trabalho caro. O WAF cobre o excesso de requisições.
- **Família na criação de conta (U2):** é um esforço. Se a gravação falhar, a família nasce na primeira renovação.
## Pendências
- Cognito real: rotação, `PreventUserExistenceErrors`, fluxos e a medição de tempo com e sem conta (RT-20 e RT-21) no Build and Test, dependentes da U1b.
- Appium da U4 e do KYC no simulador: não executados nesta sessão (pedido do usuário). Android pendente do JDK 17.
