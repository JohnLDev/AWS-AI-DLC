# Infraestrutura compartilhada

Este documento lista os recursos que a U1b (Infraestrutura AWS, adiada) precisa entregar e, para cada um, qual unidade o exige. Ele é atualizado a cada Infrastructure Design.

| Recurso | Exigido por | Detalhe |
|---|---|---|
| VPC em 2 zonas, NAT, VPC endpoints | U1 | `u1-plataforma/infrastructure-design/infrastructure-design.md` |
| CloudFront com WAF, ALB só aceitando o CloudFront | U1 | Pergunta 1 da U1 (opção C) |
| Origin request policy com `CloudFront-Viewer-Address` | U2 | `u2-cadastro/nfr-design/nfr-design-patterns.md`, seção 1 |
| ECS Fargate (API com 2 a 4 tasks, worker com 2), blue/green | U1 | NFR Design da U1 |
| RDS PostgreSQL Multi-AZ | U1 | Classe e versão pendentes (pergunta 3 da U1) |
| Roles de banco `kyc_migrator` e `kyc_app` | U2 | Imutabilidade (U2 NFR Design, pergunta 5) |
| Cognito user pool (Essentials) e app client | U1, U2, U4 | `u2-cadastro/infrastructure-design/infrastructure-design.md` |
| Segredos `PHONE_CODE_PEPPER`, `RATE_LIMIT_PEPPER` e credenciais do banco | U2 | Idem |
| Parâmetros SSM da U2 | U2 | Idem |
| Permissões IAM do Cognito para a API e o worker | U2 | Idem |
| Saída HTTPS para `api.pwnedpasswords.com` | U2 | Idem |
| CloudWatch (logs, dashboard, alarmes) e tópico SNS | U1, U2, U3 | 13 alarmes da U1, 6 da U2 e 9 da U3 |
| GitHub Actions com OIDC e pipeline de deploy (CI-02) | U1 | Pendente na U1b |
| Segredos `kyc/<ambiente>/didit-api-key`, `didit-webhook-secret` e `expo-access-token` | U3 | `u3-kyc/infrastructure-design/infrastructure-design.md` |
| Parâmetros SSM da U3 (`DIDIT_WORKFLOW_ID`, `ADAPTER_KYC`, `FLAG_KYC_MOCK`, `ADAPTER_PUSH`, `KYC_*`, limites de taxa) | U3 | Idem |
| Rota pública `POST /v1/webhooks/didit` no CloudFront: `POST`, sem cache, política de origem com os cabeçalhos de assinatura | U3 | Idem, "Rota do webhook" |
| WAF: tratamento do corpo grande no caminho do webhook (`SizeRestrictions_BODY` em `Count`, limite de inspeção de até 64 KB) e regra de taxa do caminho | U3 | Idem |
| Permissões da role `kyc_app` nas tabelas da U3 e `UPDATE` de `accounts` só em `status`, `kyc_retry_count` e `updated_at` | U3 | Idem, "Banco" |
| Permissões IAM de leitura dos segredos da Didit e do Expo, separadas por task | U3 | Idem, "Permissões IAM" |
| Saída HTTPS para `verification.didit.me` (API e worker) e `exp.host` (worker) | U3 | Idem, "Rede e saída" |
| Filtro de métrica do 5xx do webhook e 9 alarmes novos, mais a seção "KYC" no dashboard | U3 | 9 alarmes da U3 |
| Varredura de segredos no pipeline (Gitleaks, fixada por SHA) | U3 | Adiada pelo usuário na U3 |
| Projeto do Expo (EAS), chave APNs e credencial FCM | U3 | Fora da AWS. `u3-kyc/infrastructure-design/infrastructure-design.md`, "Aplicativo" |
| Cadastro da URL do webhook e do segredo no destino da Didit | U3 | Depois do CloudFront. `deployment-architecture.md` |
| App client do Cognito para a U4: só `ALLOW_ADMIN_USER_PASSWORD_AUTH`, rotação de refresh token com tolerância de 10 s, `PreventUserExistenceErrors`, access 15 min e refresh 7 dias | U4 | `u4-acesso/infrastructure-design/infrastructure-design.md`, "Cognito" |
| WAF: regra de taxa para `/v1/auth/` (por exemplo, 300 por 5 min por IP) | U4 | Idem, "Rotas públicas de acesso" |
| Permissões da role `kyc_app` em `login_lockouts` e `refresh_token_families` (migração `004`) | U4 | Idem, "Banco" |
| Parâmetros SSM da U4 (`LOGIN_FAILURE_MIN_MS`, `RATE_LIMIT_LOGIN_*`, `RATE_LIMIT_REFRESH_*`) | U4 | Idem, "Parâmetros" |
| Filtro de métrica do 5xx do login e 6 alarmes novos, mais a seção "Acesso" no dashboard | U4 | 7 alarmes da U4 (1 já existe da U2) |
| Teste no Build and Test: `GetTokensFromRefreshToken` com o fluxo `REFRESH_TOKEN_AUTH` desligado e medição de tempo de login com e sem conta | U4 | Idem, "Cognito" |

## Situação na U1b (Terraform gerado em `infra/`)
| Recurso | Situação | Onde |
|---|---|---|
| VPC, NAT e endpoints | Gerado | `infra/modules/network` |
| CloudFront, WAF e ALB só com CloudFront | Gerado | `infra/modules/edge` |
| Origin request policy (`CloudFront-Viewer-Address`, assinaturas) | Gerado (`allViewerAndWhitelistCloudFront`) | `infra/modules/edge` |
| ECS Fargate com blue/green | Gerado (API em blue/green nativo, worker em rolling com circuit breaker) | `infra/modules/compute` |
| RDS PostgreSQL Multi-AZ | Gerado | `infra/modules/data` |
| Roles `kyc_migrator` e `kyc_app`, `UPDATE` de `accounts` restrito | Gerado como tarefa pontual (`services/backend/scripts/db-bootstrap.ts`) | `infra/modules/compute`, `infra/scripts/run-ops-task.sh` |
| Cognito e app client (U2 e U4) | Gerado | `infra/modules/identity` |
| Segredos (peppers, banco, Didit, Expo) | Gerado. Didit e Expo recebem o valor por fora do Terraform | `infra/modules/data` |
| Parâmetros SSM (U2, U3 e U4) | Gerado | `infra/environments/workshop/main.tf` |
| IAM por role (API, worker, tarefas pontuais) | Gerado | `infra/modules/compute` |
| Saída HTTPS | Gerado (security group da aplicação) | `infra/modules/network` |
| Logs, SNS, dashboard e alarmes (U1, U2, U3, U4) | Gerado (18 alarmes de log, 6 de rotinas, alarmes de plataforma) | `infra/modules/observability` |
| GitHub Actions com OIDC | Role de envio ao ECR gerada. O deploy automático (CI-02) continua manual: `terraform apply -var image_tag=...` | `infra/modules/cicd` |
| Budgets (50%, 80% e 100%) | Gerado | `infra/environments/workshop/main.tf` |
| Certificados do RDS na imagem (`DATABASE_SSL_CA_PATH`) | Gerado | `services/backend/Dockerfile`, `services/backend/certs/` |
| Gitleaks, Expo (EAS, APNs, FCM) e cadastro do webhook na Didit | Fora do Terraform | `infra/README.md`, seção 3.6 |
