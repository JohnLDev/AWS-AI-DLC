# Infrastructure Design: U2 Cadastro e credenciais

**Situação:** o mapeamento está completo, e a criação dos recursos depende da U1b. A U2 roda inteira no ambiente local, com os adapters de mock, até a U1b existir.

## Mapeamento dos componentes lógicos

| Componente | Recurso AWS | Configuração exigida pela U2 |
|---|---|---|
| LC-U2-01 IP do cliente | CloudFront (U1b) | Origin request policy encaminhando `CloudFront-Viewer-Address` |
| LC-U2-02 Limitador de taxa | RDS PostgreSQL (U1b) | Tabela `rate_limit_counters`, criada pela migração da U2 |
| LC-U2-03 Autenticador `draft` | ECS da API | Nenhuma |
| LC-U2-04 Autenticador `jwt` | Cognito (U1b) | Saída HTTPS para `cognito-idp.us-east-1.amazonaws.com` (JWKS e emissor). Parâmetros `COGNITO_USER_POOL_ID` e `COGNITO_CLIENT_ID` no SSM. |
| LC-U2-05 `IdentityProvider` | Cognito user pool e app client (U1b) | Ver "Cognito" abaixo |
| LC-U2-06 Pwned Passwords | NAT gateway (U1b) | Saída HTTPS para `api.pwnedpasswords.com` |
| LC-U2-07 `PhoneCodeSender` | Nenhum | Envio simulado no workshop. Sem Amazon SNS SMS. |
| LC-U2-08 Intenções de identidade | RDS e ECS do worker | Role do worker com `cognito-idp:AdminDeleteUser` |
| LC-U2-09 Gatilhos de imutabilidade | RDS | Roles `kyc_migrator` (dona das tabelas) e `kyc_app` (sem `UPDATE` e `DELETE` nas tabelas imutáveis) |
| LC-U2-10 Rotinas de limpeza | ECS do worker | Nenhuma além da U1 |

## Cognito

| Item | Valor |
|---|---|
| User pool | Plano Essentials. Login por nome de usuário (UUID), sem alias de e-mail nem de telefone, porque o CPF e o celular ficam só no banco da aplicação. |
| Política de senha | Mínimo de 8 caracteres, sem exigir maiúscula, número ou símbolo (R-PWD-03). A checagem de senha vazada é feita pela aplicação. |
| Criação de usuário | `AdminCreateUser` com `MessageAction=SUPPRESS`, porque nenhum e-mail ou SMS do Cognito é enviado. Em seguida, `AdminSetUserPassword` com `Permanent=true`. |
| App client | Sem client secret. Só o fluxo `ALLOW_ADMIN_USER_PASSWORD_AUTH`. Fluxos de cliente público (SRP, `USER_PASSWORD_AUTH`) desligados. `ALLOW_REFRESH_TOKEN_AUTH` fica desligado, porque a rotação de refresh token (U4) usa `GetTokensFromRefreshToken` (corrigido no Infrastructure Design da U4). |
| Tokens | Access e ID de 15 min, refresh de 7 dias. Rotação do refresh token ligada, para a U4 (AUT-02). |
| Proteção | `PreventUserExistenceErrors` ligado, e exclusão protegida (`DeletionProtection = ACTIVE`) |
| MFA | Desligado. Não há contas administrativas no escopo, e a SECURITY-12 exige MFA só para administradores. |
| Recuperação de conta | Desligada, porque a recuperação de senha está fora do escopo (`vision.md`) |

## Permissões IAM

| Role | Ações | Recurso |
|---|---|---|
| Task da API | `cognito-idp:AdminCreateUser`, `AdminSetUserPassword`, `AdminInitiateAuth`, `AdminDeleteUser` | ARN do user pool |
| Task da API | `secretsmanager:GetSecretValue` | ARNs dos segredos `PHONE_CODE_PEPPER`, `RATE_LIMIT_PEPPER` e credencial do banco `kyc_app` |
| Task do worker | `cognito-idp:AdminDeleteUser` | ARN do user pool |
| Task do worker | `secretsmanager:GetSecretValue` | ARN da credencial do banco `kyc_app` |
| Pipeline, passo de migração | `secretsmanager:GetSecretValue` | ARN da credencial do banco `kyc_migrator` |

Não há curingas. As ações de leitura e de escrita ficam em statements separados, conforme a SECURITY-06.

## Parâmetros (SSM) e segredos (Secrets Manager)

| Nome | Tipo | Valor ou origem |
|---|---|---|
| `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` | SSM | Saídas do Terraform da U1b |
| `CLIENT_IP_SOURCE` | SSM | `cloudfront` |
| `RATE_LIMIT_*` (R-RL-01 a 04) | SSM | Valores do Functional Design, ajustáveis no workshop |
| `DRAFT_TTL_HOURS` | SSM | 168 |
| `FLAG_PHONE_CODE_SIMULATED` | SSM | `true` no `workshop` |
| `ADAPTER_IDENTITY` | SSM | `real` na AWS |
| `PHONE_CODE_PEPPER`, `RATE_LIMIT_PEPPER` | Secrets Manager | 32 bytes aleatórios cada, gerados pelo Terraform (`random_password`) |
| Credenciais `kyc_app` e `kyc_migrator` | Secrets Manager | Gerenciadas pelo RDS ou pelo Terraform |

## Alarmes

Os 6 alarmes do NFR Design da U2 usam as métricas EMF no namespace `KycOnboarding` e publicam no tópico SNS da U1. Eles são criados pelo módulo `observability` do Terraform da U1b.

## Custo adicional estimado

| Item | Custo |
|---|---|
| Cognito Essentials | Dentro da faixa gratuita de usuários ativos por mês no volume do workshop. O valor de produção fica para confirmar na U1b com a tabela de preços atual. |
| Pwned Passwords | Gratuito |
| Demais | Sem custo novo. Usa o RDS, o ECS e o CloudWatch da U1. |
