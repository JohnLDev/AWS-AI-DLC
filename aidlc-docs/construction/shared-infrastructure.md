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
| Cognito user pool (Essentials) e app client | U1, U2 | `u2-cadastro/infrastructure-design/infrastructure-design.md` |
| Segredos `PHONE_CODE_PEPPER`, `RATE_LIMIT_PEPPER` e credenciais do banco | U2 | Idem |
| Parâmetros SSM da U2 | U2 | Idem |
| Permissões IAM do Cognito para a API e o worker | U2 | Idem |
| Saída HTTPS para `api.pwnedpasswords.com` | U2 | Idem |
| CloudWatch (logs, dashboard, alarmes) e tópico SNS | U1, U2 | 13 alarmes da U1 e 6 da U2 |
| GitHub Actions com OIDC e pipeline de deploy (CI-02) | U1 | Pendente na U1b |
