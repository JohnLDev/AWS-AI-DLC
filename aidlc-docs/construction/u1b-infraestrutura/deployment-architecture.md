# Arquitetura de implantação: U1b Infraestrutura AWS

**Situação:** código Terraform gerado e validado sem acesso à AWS (`fmt`, `validate` e `terraform test`). O `apply` real depende das credenciais do usuário. Guia de uso: `infra/README.md`.

## Decisões aplicadas (U1 Infrastructure Design, perguntas 2 a 9)

| Pergunta | Decisão | Onde está no código |
|---|---|---|
| 2. Conta | Dedicada, ID por variável, com `allowed_account_ids` no provider | `variables.tf`, `versions.tf` |
| 3. RDS | `db.t4g.medium` Multi-AZ, PostgreSQL 18, gp3 de 20 GB (cresce até 100 GB), KMS, TLS obrigatório, backup de 7 dias | `modules/data` |
| 4. Fargate | ARM64. API com 0,5 vCPU e 1 GB (2 a 4 tasks). Worker com 0,25 vCPU e 0,5 GB (2 tasks) | `modules/compute` |
| 5. NAT | Um por zona | `modules/network` |
| 7. Lock do state | Nativo do S3 (`use_lockfile`) | `bootstrap`, `backend.hcl.example` |
| 8. E-mails | `alert_emails` (alarmes e orçamento) | `modules/observability`, `main.tf` |
| 9. Budgets | 50%, 80% e 100% | `main.tf` |

## Topologia

```mermaid
flowchart LR
  App[App mobile] --> CF[CloudFront com WAF]
  Didit[Didit] --> CF
  CF -->|HTTP e cabecalho secreto| ALB[ALB]
  ALB --> API[ECS Fargate API]
  API --> RDS[(RDS PostgreSQL Multi-AZ)]
  API --> COG[Cognito]
  Worker[ECS Fargate worker] --> RDS
  Worker --> COG
  Worker -->|HTTPS via NAT| EXT[Didit e Expo]
  API -->|HTTPS via NAT| EXT
  API --> SSM[SSM e Secrets Manager]
  Worker --> SSM
```

Texto equivalente: o app e a Didit chamam o CloudFront (WAF associado). O CloudFront encaminha ao ALB por HTTP com o cabeçalho `X-Origin-Verify`. O ALB, que só aceita o prefix list do CloudFront, encaminha para a API no Fargate. API e worker acessam o RDS (sub-redes de dados, sem rota para a internet), o Cognito, o SSM e o Secrets Manager (por VPC endpoints) e a Didit e o Expo (por NAT).

## Mapa de recursos

| Módulo | Recursos principais |
|---|---|
| `network` | VPC `10.20.0.0/16`, 2 zonas, sub-redes públicas, de aplicação e de dados, NAT por zona, endpoint S3 e 6 endpoints de interface, security groups encadeados (ALB, app, banco), flow logs |
| `data` | Chave KMS com rotação, RDS com senha do administrador gerenciada pelo RDS, segredos `db-app`, `db-migrator`, `peppers`, `didit`, `expo` |
| `identity` | User pool Essentials (só criação pelo admin, sem MFA nem recuperação) e app client sem segredo, só `ALLOW_ADMIN_USER_PASSWORD_AUTH`, rotação de refresh token com tolerância de 10 s, access de 15 min e refresh de 7 dias, revogação ligada |
| `edge` | ALB com logs de acesso, 2 target groups (blue e green), listener que responde 403 sem o cabeçalho, regra que esconde `/health/deep` (404), CloudFront com política de origem que repassa os cabeçalhos de assinatura e `CloudFront-Viewer-Address`, WAF (3 regras de taxa, bloqueio de corpo grande, Known Bad Inputs, Common com `SizeRestrictions_BODY` em Count), logs do WAF |
| `compute` | ECR imutável, cluster com Container Insights, task definitions da API, do worker e das tarefas pontuais, serviços (blue/green na API), auto scaling, execution roles e task roles separadas por perfil, parâmetros SSM |
| `observability` | Tópico SNS criptografado, assinaturas de e-mail, 18 alarmes sobre logs, 6 de rotinas paradas, alarmes de ALB, ECS, RDS, WAF, saúde profunda e outbox, eventos do RDS, dashboard com seções API, banco, KYC e Acesso |
| `cicd` | Provedor OIDC do GitHub e role de envio de imagens ao ECR, restrita ao repositório e à branch `main` |

## Cobertura da lista de recursos compartilhados

Todas as linhas de `aidlc-docs/construction/shared-infrastructure.md` têm correspondência no Terraform, exceto as que ficam fora da AWS (projeto do Expo, chave APNs, credencial FCM, cadastro do webhook no console da Didit) e a varredura de segredos no pipeline (Gitleaks, adiada pelo usuário). A coluna "Situação na U1b" daquele documento mostra o detalhe.

## Fluxo de implantação

1. `bootstrap`: bucket do state.
2. `environments/workshop`: rede, banco, Cognito, borda, ECS com 0 tasks, observabilidade.
3. Imagem ARM64 enviada ao ECR.
4. Tarefas pontuais no ECS: `db-bootstrap`, `migrate`, `db-bootstrap`.
5. `deploy_services = true`: API e worker sobem.
6. Segredos da Didit e do Expo carregados com o AWS CLI, depois `kyc_adapter = "real"`.

## Desvios em relação ao design

| Desvio | Motivo | Mitigação |
|---|---|---|
| CloudFront para ALB em HTTP | Sem domínio, não há certificado no ALB (decisão Q1 C) | Prefix list do CloudFront e cabeçalho secreto. HTTPS de ponta a ponta quando houver domínio |
| Sem política de escala por requisições por alvo | O blue/green troca o target group de produção | Escala por CPU a 60% |
| Segredos injetados pelo ECS em vez de lidos pelo SDK | Evita permissão de leitura de segredos na task role e aproveita `secrets` do ECS | Execution role com `GetSecretValue` só nos segredos de cada serviço |
| Rotação automática de senhas não implementada | Fora do escopo do workshop | Procedimento manual no README |
| Papel `kyc_app` com `UPDATE` de `accounts` limitado | Implementado em `scripts/db-bootstrap.ts`, na segunda execução | Idempotente |

## Perfil de custo mínimo (teste)

Pedido do usuário em 2026-12-11: reduzir o ambiente ao máximo. O padrão do repositório continua o design completo. O perfil de teste é ligado por variáveis (`infra/environments/workshop/terraform.tfvars`, ignorado pelo git): sem NAT e sem endpoints (tasks em sub-redes públicas com IP público), sem WAF, sem Container Insights, RDS `db.t4g.micro` em uma zona, uma task da API e uma do worker, logs de 7 dias. Estimativa de 80 a 100 USD por mês. Plano real contra a conta: 199 recursos a criar. Desvios adicionais aceitos para o teste: sem alta disponibilidade, sem WAF, tasks com IP público e sem alarmes de tasks abaixo do mínimo.

## Pontos que só a conta AWS confirma

- Aceitação do `apply` (limites de serviço, nomes únicos, permissões).
- Blue/green nativo do ECS com `alarms` e regra de listener (primeiro deploy e primeiro rollback).
- Entrega de logs do CloudFront no bucket e do WAF no CloudWatch.
- Cognito: `GetTokensFromRefreshToken` com `ALLOW_REFRESH_TOKEN_AUTH` desligado e medição de tempo de login (RT-20 e RT-21).
- Dimensões das métricas do WAF no escopo CloudFront (`Region = Global`).
