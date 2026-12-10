# Infrastructure Design: U4 Acesso
**Situação:** o mapeamento está completo, e a criação dos recursos depende da U1b. A U4 roda inteira no ambiente local com `ADAPTER_IDENTITY=mock` (rotação, reuso e tolerância em memória), e o Cognito real é exercitado no Build and Test.
## Mapeamento dos componentes lógicos
| Componente | Recurso AWS | Configuração exigida pela U4 |
|---|---|---|
| LC-U4-01 Domínio do bloqueio | Nenhum | Código |
| LC-U4-02 `LockoutRepository` | RDS (U1b) | Tabela `login_lockouts` da migração `004_auth_sessions.ts`. Permissões da role `kyc_app` (ver "Banco") |
| LC-U4-03 `LoginService` | ECS (API), CloudFront, WAF, ALB | Rota pública `POST /v1/auth/sessions`. Ver "Rotas públicas de acesso" |
| LC-U4-04 `SessionService` e LC-U4-05 `TokenFamilyRepository` | ECS (API) e RDS | Tabela `refresh_token_families` |
| LC-U4-06 Piso de tempo | Nenhum | Código. `LOGIN_FAILURE_MIN_MS` no SSM |
| LC-U4-07 Adapter do Cognito (ampliado) | Cognito e NAT (U1b) | `GetTokensFromRefreshToken` e `RevokeToken` no app client. Ver "Cognito" |
| LC-U4-08 Mock de identidade | Nenhum | Só `local` e `workshop` (trava de mocks da U1) |
| LC-U4-09 Rotas `auth` e `home` | CloudFront, WAF, ALB | `GET /v1/home` e `DELETE /v1/auth/sessions/current` usam o JWT. `POST /v1/auth/sessions/refresh` é pública |
| LC-U4-10 `HomeService` | RDS | Nenhuma além das permissões de leitura de `accounts` |
| LC-U4-11 `AuthCleanupJob` | ECS do worker | Advisory lock no RDS, chave 2007. Permissão `DELETE` nas duas tabelas novas |
| LC-U4-12 Métricas e registro de login | CloudWatch Logs e métricas EMF (U1b) | Filtro de métrica para os 5xx do login (ver "Alarmes") |
| LC-U4-13 e 14 App | Nenhum | Sem módulo nativo novo, sem build novo além do já planejado |
## Rotas públicas de acesso
| Camada | Configuração |
|---|---|
| CloudFront, comportamento padrão da API | `POST` e `DELETE` permitidos (a U1b já libera os métodos da API). Sem cache. A origin request policy já encaminha `Authorization`, `Content-Type`, `X-Correlation-Id` e `CloudFront-Viewer-Address`. A U4 não acrescenta cabeçalho nenhum. |
| WAF, conjunto de regras comum | Corpos de login e de renovação têm menos de 1 KB. A regra `SizeRestrictions_BODY` não interfere. |
| **WAF, regra de taxa (nova)** | Regra baseada em taxa para o caminho `/v1/auth/` (por exemplo, 300 requisições por 5 minutos por IP), além dos limites de 20 logins por minuto e 60 renovações por minuto por IP da aplicação. O WAF protege antes do ALB, e a aplicação conta por IP em janela fixa. Os dois não se substituem. Excesso responde `403` do WAF (o app trata como erro genérico). |
| ALB | O listener já encaminha `/v1/*` ao target group da API. Nada novo. |
| Aplicação | Schema estrito, limite de 100 KB, limites por IP, bloqueio por CPF e piso de tempo (NFR Design). |
## Cognito
Complementa a seção "Cognito" de `u2-cadastro/infrastructure-design/infrastructure-design.md`. A U4 exige a configuração abaixo no app client:
| Item | Valor | Motivo |
|---|---|---|
| Sem client secret | Mantido | O app client só é usado pelo backend com `Admin*` e pelas operações públicas `GetTokensFromRefreshToken` e `RevokeToken` |
| `ExplicitAuthFlows` | Só `ALLOW_ADMIN_USER_PASSWORD_AUTH` | O login usa `AdminInitiateAuth`. Fluxos de cliente público (SRP, `USER_PASSWORD_AUTH`) desligados. `ALLOW_REFRESH_TOKEN_AUTH` desligado, porque a documentação do Cognito diz que a rotação de refresh token não funciona com esse fluxo |
| `RefreshTokenRotation` | `Feature = ENABLED`, `RetryGracePeriodSeconds = 10` | U4-NFR-SEG-07. Os 10 s e os 2 s de folga do backend formam a tolerância de 12 s |
| `PreventUserExistenceErrors` | `ENABLED` | Usuário inexistente e senha errada voltam como `NotAuthorizedException` (U4-NFR-SEG-03) |
| Validade dos tokens | Access e ID de 15 min, refresh de 7 dias | FR-12. A rotação não estende os 7 dias |
| Revogação de token | `EnableTokenRevocation = true` (padrão) | `RevokeToken` precisa dela |
**Confirmação pendente (U1b e Build and Test):** conferir com o Cognito real que `GetTokensFromRefreshToken` funciona com `ALLOW_REFRESH_TOKEN_AUTH` desligado e a rotação ligada. Se o Cognito exigir o flag, ele é ligado: o fluxo `REFRESH_TOKEN_AUTH` fica inutilizável com a rotação ligada, e o código nunca o chama. Se `GetTokensFromRefreshToken` não devolver um novo refresh token (rotação desligada por engano), o `SessionService` mantém a família como está e devolve o mesmo token, o que o teste de contrato cobre.
## Permissões IAM
`GetTokensFromRefreshToken` e `RevokeToken` são operações públicas do app client (sem client secret), autorizadas pelo próprio token, e não exigem permissão IAM. As demais já existem da U2.
| Role | Ações | Recurso |
|---|---|---|
| Task da API | `cognito-idp:AdminInitiateAuth` (e as de criação de usuário da U2) | ARN do user pool |
| Task do worker | Nenhuma nova (a rotina de limpeza só usa o banco) | |
Sem curingas, conforme a SECURITY-06.
## Banco (RDS)
A migração `004_auth_sessions.ts` roda com a role `kyc_migrator` e é aditiva e compatível com a versão anterior. Ela cria `login_lockouts` e `refresh_token_families`, os índices (NFR Design, seção 11) e as permissões abaixo para a role `kyc_app`:
| Tabela | Permissões de `kyc_app` | Motivo |
|---|---|---|
| `login_lockouts` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | Reserva, liquidação e limpeza |
| `refresh_token_families` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | Emissão, rotação, revogação e limpeza |
| `accounts` | `SELECT` (já existe) | Busca por CPF e nome. Sem `UPDATE` novo |
As tabelas novas não têm gatilho de imutabilidade e não guardam dado pessoal em claro.
## Parâmetros (SSM)
| Nome | Valor |
|---|---|
| `LOGIN_FAILURE_MIN_MS` | 600 (mínimo 0, máximo 5000) |
| `RATE_LIMIT_LOGIN_PER_IP_MINUTE` | 20 |
| `RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR` | 100 |
| `RATE_LIMIT_REFRESH_PER_IP_MINUTE` | 60 |
Sem segredo novo. O pepper do bloqueio reaproveita `RATE_LIMIT_PEPPER` (U2).
## Rede e saída
| Destino | Porta | Origem | Observação |
|---|---|---|---|
| `cognito-idp.<região>.amazonaws.com` | 443 | API | Login, renovação e revogação (já liberado pela U2) |
| Banco | 5432 | API e worker | Como na U1 |
Nada novo. Não há destino externo novo.
## Alarmes e dashboard
Os 7 alarmes do NFR Design da U4 (seção 6) usam o tópico SNS da U1. O módulo `observability` do Terraform da U1b os cria.
| Alarme | Fonte |
|---|---|
| `LoginFailed`, `LoginLocked`, `RefreshReuseDetected`, `LogoutRevokeFailed` | Métricas EMF emitidas pela aplicação |
| Cognito com breaker aberto | Alarme `IdentityProviderUnavailable` da U2, que já existe |
| Erros 5xx do login | **Filtro de métrica** nos logs estruturados da API: linhas `request completed` com `route = /v1/auth/sessions` e `status >= 500`, contadas contra o total da rota |
| Limpeza parada | `JobRun{Job=AuthCleanupJob,Outcome=OK}` |
O dashboard ganha a seção "Acesso" (logins por resultado, bloqueios por nível, reuso de refresh token e tempo do login p50 e p95). As métricas não levam conta, CPF, IP nem token.
## Custos
| Item | Estimativa |
|---|---|
| Cognito Essentials | Sem custo novo: login e renovação não criam usuário novo, e o volume cabe na faixa gratuita do workshop |
| WAF, regra de taxa | Uma regra a mais por web ACL, centavos por mês no workshop |
| RDS | Duas tabelas pequenas. Sem custo relevante |
| CloudWatch | 4 métricas novas e a seção do dashboard, no uso gratuito do workshop |
