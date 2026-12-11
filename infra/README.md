# Infraestrutura AWS (U1b)

Terraform do ambiente `workshop`: rede, banco, Cognito, borda (CloudFront, WAF e ALB), ECS Fargate, observabilidade, orçamento e a role de CI. Região única: `us-east-1`.

```text
infra/
├── bootstrap/                 bucket S3 do state (roda uma vez, state local)
├── environments/workshop/     ambiente (state remoto no S3)
├── modules/
│   ├── network/               VPC em 2 zonas, NAT por zona, endpoints, security groups, flow logs
│   ├── data/                  KMS, RDS PostgreSQL Multi-AZ, segredos
│   ├── identity/              Cognito (Essentials) e app client
│   ├── edge/                  ALB, CloudFront, WAF, bucket de logs
│   ├── compute/               ECR, ECS (API, worker, tarefas pontuais), IAM, SSM, auto scaling
│   ├── observability/         SNS, alarmes, filtros de métrica, dashboard, eventos do RDS
│   └── cicd/                  role do GitHub Actions via OIDC (envio de imagem ao ECR)
└── scripts/run-ops-task.sh    roda db-bootstrap e migrate no ECS
```

## 1. Configurar as credenciais da AWS

O Terraform e o AWS CLI usam a mesma cadeia de credenciais. Você só precisa de uma das opções abaixo. Nenhuma credencial entra no repositório, no chat ou em arquivo `.tf`.

### Antes de tudo: conta dedicada

A decisão Q2 pede uma conta AWS só para este projeto. O ID dela (12 dígitos) vai na variável `aws_account_id`. O provider usa `allowed_account_ids`, então o Terraform recusa aplicar em qualquer outra conta.

Não use o usuário root para o dia a dia. Use-o só para criar o acesso abaixo e ative MFA nele.

### Opção A (recomendada): IAM Identity Center (SSO)

Credenciais temporárias, sem chave de acesso guardada no disco.

1. No console da AWS, na conta de gerenciamento ou na conta dedicada, abra **IAM Identity Center** e clique em **Enable**.
2. Em **Users**, crie o seu usuário (e-mail). Confirme o convite que chega por e-mail e cadastre o MFA.
3. Em **Permission sets**, crie um conjunto com a política `AdministratorAccess`. O Terraform cria roles e políticas de IAM, então um perfil sem permissão de IAM não basta. Como a conta é dedicada, o risco fica contido. Reduza depois, se quiser.
4. Em **AWS accounts**, selecione a conta dedicada, clique em **Assign users or groups** e atribua o seu usuário com esse permission set.
5. No terminal:

```bash
aws configure sso
# SSO session name:        kyc
# SSO start URL:           (a "AWS access portal URL" mostrada no Identity Center)
# SSO region:              us-east-1
# SSO registration scopes: sso:account:access
# Escolha a conta dedicada e o permission set. Profile name: kyc-workshop

aws sso login --profile kyc-workshop
export AWS_PROFILE=kyc-workshop
aws sts get-caller-identity
```

O último comando deve mostrar o `Account` igual ao `aws_account_id`. Quando a sessão expirar, rode `aws sso login --profile kyc-workshop` de novo.

### Opção B: usuário IAM com chave de acesso

Use só se não puder usar SSO. A chave é uma credencial de longa duração, então proteja-a.

1. No console, **IAM > Users > Create user** (por exemplo, `terraform-kyc`), sem acesso ao console.
2. Anexe a política `AdministratorAccess` (conta dedicada).
3. Em **Security credentials**, crie uma **Access key** para "Command Line Interface". Copie os dois valores uma vez.
4. No terminal (o `aws configure` pede os valores e grava em `~/.aws/credentials`, fora do repositório):

```bash
aws configure --profile kyc-workshop
# AWS Access Key ID:     (cole)
# AWS Secret Access Key: (cole)
# Default region name:   us-east-1
# Default output format: json

export AWS_PROFILE=kyc-workshop
aws sts get-caller-identity
```

5. Ao terminar o workshop, desative e apague a chave (**IAM > Users > Security credentials > Deactivate/Delete**).

### Opção C: variáveis de ambiente (sessão temporária)

Útil para uma sessão curta, por exemplo com credenciais copiadas do portal do SSO:

```bash
export AWS_ACCESS_KEY_ID=...
export AWS_SECRET_ACCESS_KEY=...
export AWS_SESSION_TOKEN=...   # só em credenciais temporárias
export AWS_DEFAULT_REGION=us-east-1
```

Elas valem só para o terminal atual. Não as coloque em `~/.zshrc` nem em arquivos do projeto.

### GitHub Actions (sem chave)

O módulo `cicd` cria a role `kyc-workshop-github-ecr-push`, que o GitHub assume por OIDC e só aceita execuções da branch `main` do repositório `JohnLDev/AWS-AI-DLC`. Ela só tem permissão de enviar imagens ao ECR. No workflow, use `aws-actions/configure-aws-credentials` com `role-to-assume` igual ao output `github_ecr_push_role_arn` e `permissions: id-token: write`. Não crie secrets de chave de acesso no GitHub.

### Regras

- Nunca faça commit de `~/.aws`, `terraform.tfvars`, `backend.hcl` ou arquivos de state. O `.gitignore` já cobre os três.
- Nunca cole chaves ou valores de segredos em chat, issue ou log.
- Confirme a conta com `aws sts get-caller-identity` antes de qualquer `terraform apply`.

## 2. Ferramentas

| Ferramenta        | Versão testada                                     | Uso                                            |
| ----------------- | -------------------------------------------------- | ---------------------------------------------- |
| Terraform         | 1.13 (mínimo 1.10, por causa do lock nativo do S3) | infraestrutura                                 |
| AWS CLI           | 2.x                                                | credenciais, tarefas pontuais, segredos        |
| Docker com buildx | 29                                                 | imagem ARM64 do backend                        |
| jq                | qualquer                                           | script de tarefas pontuais e carga de segredos |

## 3. Implantação, na ordem

### 3.1. Bucket do state (uma vez)

```bash
cd infra/bootstrap
terraform init
terraform apply -var aws_account_id=<ID da conta>
terraform output -raw backend_config > ../environments/workshop/backend.hcl
```

O bootstrap usa state local (`infra/bootstrap/terraform.tfstate`, ignorado pelo git). Guarde esse arquivo: sem ele, o Terraform não reconhece o bucket já criado. O bucket tem versionamento, criptografia KMS, acesso público bloqueado e `prevent_destroy`.

### 3.2. Ambiente, sem tasks ainda

```bash
cd ../environments/workshop
cp terraform.tfvars.example terraform.tfvars   # preencha aws_account_id e alert_emails
terraform init -backend-config=backend.hcl
terraform plan -out=workshop.tfplan
terraform apply workshop.tfplan
```

O primeiro `apply` leva de 25 a 40 minutos (RDS Multi-AZ e CloudFront são os mais lentos). Com `deploy_services = false` (padrão), a API e o worker ficam com 0 tasks, porque o ECR ainda está vazio.

Depois do apply:

- Abra os e-mails da AWS (SNS e Budgets) e confirme as inscrições. Sem isso, os alertas não chegam.
- Anote `terraform output api_base_url`.

### 3.3. Imagem do backend (ARM64)

```bash
cd ../../..   # raiz do repositório
ECR=$(terraform -chdir=infra/environments/workshop output -raw ecr_repository_url)
TAG=$(git rev-parse --short=12 HEAD)
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin "${ECR%%/*}"
docker buildx build --platform linux/arm64 -f services/backend/Dockerfile -t "$ECR:$TAG" --push .
```

As tags do ECR são imutáveis: use uma tag nova a cada versão (o SHA do commit).

### 3.4. Papéis do banco e migrações

O banco usa dois papéis: `kyc_migrator` (dono das tabelas, roda as migrações) e `kyc_app` (usado pela API e pelo worker, sem DDL). Os passos abaixo precisam da imagem já enviada. Informe a tag com `-var image_tag=$TAG`:

```bash
cd infra/environments/workshop
terraform apply -var image_tag=$TAG          # registra as tarefas pontuais com a imagem
../../scripts/run-ops-task.sh db-bootstrap   # cria os papéis
../../scripts/run-ops-task.sh migrate        # migrações 001 a 004
../../scripts/run-ops-task.sh db-bootstrap   # concede os privilégios nas tabelas criadas
```

O `db-bootstrap` é idempotente. A segunda execução aplica os privilégios padrão e a restrição de `UPDATE` em `accounts` (só `status`, `kyc_retry_count` e `updated_at`).

### 3.5. Subir API e worker

```bash
terraform apply -var image_tag=$TAG -var deploy_services=true
```

O Application Auto Scaling leva o número de tasks ao mínimo configurado (2 da API e 2 do worker) em um ou dois minutos. Confira:

```bash
URL=$(terraform output -raw api_base_url)
curl -s -o /dev/null -w '%{http_code}\n' "$URL/health"        # 200
curl -s -o /dev/null -w '%{http_code}\n' "$URL/health/deep"   # 404 (só interno)
```

O ALB só aceita tráfego do CloudFront. Um acesso direto ao DNS do ALB devolve 403.

### 3.6. Segredos da Didit e do Expo (fora do Terraform)

O Terraform cria os recipientes `kyc/workshop/didit` e `kyc/workshop/expo` com o valor `REPLACE_ME` e nunca sobrescreve o conteúdo. Carregue os valores reais sem passar por arquivo nem histórico do shell:

```bash
read -rs "DIDIT_API_KEY?DIDIT_API_KEY: "; echo
read -rs "DIDIT_WEBHOOK_SECRET?DIDIT_WEBHOOK_SECRET (mínimo 32 caracteres): "; echo
aws secretsmanager put-secret-value --secret-id kyc/workshop/didit \
  --secret-string "$(jq -n --arg k "$DIDIT_API_KEY" --arg w "$DIDIT_WEBHOOK_SECRET" \
    '{DIDIT_API_KEY:$k, DIDIT_WEBHOOK_SECRET:$w}')"
unset DIDIT_API_KEY DIDIT_WEBHOOK_SECRET
```

(`read -rs "var?texto"` é a sintaxe do zsh. No bash, use `read -rsp "texto" var`.)

Para o token do Expo, o formato é `{"EXPO_ACCESS_TOKEN":"..."}` no segredo `kyc/workshop/expo`.

Depois ligue a Didit real e reinicie as tasks. No `terraform.tfvars`:

```hcl
kyc_adapter       = "real"
didit_workflow_id = "<id do workflow da Didit>"
# inject_expo_token = true   # se carregou o token do Expo
```

```bash
terraform apply -var image_tag=$TAG -var deploy_services=true
```

Com `kyc_adapter = "real"`, as tasks passam a receber `DIDIT_API_KEY` e `DIDIT_WEBHOOK_SECRET`. Se os valores ainda forem `REPLACE_ME`, a API recusa a inicialização (o segredo do webhook precisa de 32 caracteres ou mais), e o alarme `ConfigStartupRefused` dispara.

No console da Didit, cadastre como URL do webhook o output `didit_webhook_url` e o mesmo `DIDIT_WEBHOOK_SECRET`.

### 3.7. App

Gere o app com `EXPO_PUBLIC_API_URL=<output api_base_url>`.

## 4. Nova versão

1. Construa e envie a imagem com uma tag nova (3.3).
2. `../../scripts/run-ops-task.sh migrate` (e `db-bootstrap` de novo se a migração criou tabelas).
3. `terraform apply -var image_tag=<nova tag> -var deploy_services=true`.

Com `blue_green = true`, o ECS sobe as tasks novas em paralelo, troca o tráfego e mantém as antigas por 10 minutos (bake). O alarme `kyc-workshop-api-deploy-5xx` dispara o rollback automático. Para reverter à mão, use o console do ECS (**Roll back**) ou volte a `image_tag` anterior.

## 5. Custos

Estimativa mensal em `us-east-1`, ligado 24 h (confira na calculadora da AWS, os preços mudam):

| Item                                              | USD aproximado                       |
| ------------------------------------------------- | ------------------------------------ |
| RDS `db.t4g.medium` Multi-AZ, 20 GB gp3           | 100                                  |
| 2 NAT gateways                                    | 65 mais tráfego                      |
| VPC endpoints de interface (6 serviços, 2 zonas)  | 85                                   |
| ALB                                               | 20                                   |
| Fargate (2 a 4 tasks da API, 2 do worker, ARM64)  | 60                                   |
| WAF, CloudFront, KMS, CloudWatch, Secrets Manager | 30 a 60                              |
| Cognito Essentials                                | 0 até 10 mil usuários ativos por mês |

Total próximo de 350 a 400 USD por mês. O orçamento padrão é 400 USD (`monthly_budget_usd`) com alertas em 50%, 80% e 100%. Para reduzir, use `enable_interface_endpoints = false` (economiza cerca de 85, e o tráfego da AWS passa pelo NAT) e `db_multi_az = false` (só para testes, e muda o RTO).

### Perfil de custo mínimo (teste)

O bloco comentado no fim de `terraform.tfvars.example` reduz o custo para cerca de 80 a 100 USD por mês:

| Variável                                                                                                                                       | Efeito                                                                                                           | Perda                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `nat_mode = "none"`                                                                                                                            | Sem NAT gateways. As tasks rodam nas sub-redes públicas, com IP público e security group sem entrada além do ALB | Tasks com IP público                     |
| `enable_interface_endpoints = false`                                                                                                           | Sem os 6 endpoints de interface                                                                                  | Tráfego da AWS pela internet             |
| `enable_waf = false`                                                                                                                           | Sem WAF no CloudFront                                                                                            | Sem rate limit nem regras gerenciadas    |
| `container_insights = false`                                                                                                                   | Sem métricas por task                                                                                            | Sem os alarmes de tasks abaixo do mínimo |
| `db_instance_class = "db.t4g.micro"`, `db_multi_az = false`, `db_backup_retention_days = 1`, sem Performance Insights e monitoramento avançado | Banco pequeno em uma zona                                                                                        | Sem alta disponibilidade e RTO maior     |
| `api_min_tasks = 1`, `worker_tasks = 1`, `api_cpu = 256`                                                                                       | Fargate mínimo                                                                                                   | Sem redundância                          |
| `log_retention_days = 7`                                                                                                                       | Menos retenção                                                                                                   | Menos histórico                          |
| `deletion_protection = false`, `db_skip_final_snapshot = true`, `secret_recovery_window_days = 0`                                              | Destruir sem etapas extras                                                                                       | Sem proteção contra remoção acidental    |

Para pausar sem destruir: `deploy_services = false` zera as tasks e `aws rds stop-db-instance --db-instance-identifier kyc-workshop` para o banco (a AWS o religa após 7 dias). Ficam o ALB e o armazenamento, cerca de 1 USD por dia.

Se não for usar o ambiente, destrua-o (seção 7). NAT e RDS cobram mesmo sem tráfego.

## 6. Decisões e desvios em relação ao design

| Tema                          | Situação                                                                                                                                                                                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HTTP entre CloudFront e ALB   | Sem domínio próprio não há certificado no ALB. O tráfego CloudFront para ALB vai por HTTP dentro da rede da AWS. Mitigação: security group só com o prefix list do CloudFront e cabeçalho secreto conferido no listener. Com domínio, troque por HTTPS de ponta a ponta.                         |
| TLS mínimo do viewer          | O certificado padrão `*.cloudfront.net` não permite escolher a versão mínima do TLS. Com domínio e certificado ACM, defina TLS 1.2.                                                                                                                                                              |
| Blue/green                    | Usa o blue/green nativo do ECS (provider AWS 6.x). A política de escala por `ALBRequestCountPerTarget` não entra, porque o target group muda a cada troca. A API escala só por CPU a 60%.                                                                                                        |
| Segredos nas tasks            | A execution role injeta os segredos como variáveis de ambiente (`secrets` do ECS). A configuração não secreta vem do SSM em `/kyc/workshop/`, lida pelo próprio backend (`CONFIG_SOURCE=aws`).                                                                                                   |
| Senhas geradas pelo Terraform | As senhas dos papéis do banco e os peppers são gerados pelo Terraform e ficam no state (bucket privado e criptografado) e no Secrets Manager. Não há rotação automática: para trocar, rode `terraform apply -replace=...` no `random_password` e rode `db-bootstrap` e depois reinicie as tasks. |
| Cabeçalho `X-Origin-Verify`   | Gerado pelo Terraform e visível na configuração do CloudFront. Para rotacionar, use `terraform apply -replace=module.edge.random_password.origin_secret`.                                                                                                                                        |
| WAF e corpo grande            | `SizeRestrictions_BODY` do grupo comum fica em `Count`. Uma regra própria bloqueia corpo acima de 8 KB em todas as rotas, menos no webhook da Didit.                                                                                                                                             |
| Logs                          | ALB e CloudFront gravam no bucket `kyc-workshop-edge-logs-<conta>` (90 dias). O WAF grava no CloudWatch (`aws-waf-logs-kyc-workshop`), com `authorization` e as assinaturas redigidas.                                                                                                           |
| Alarmes                       | Os alarmes de aplicação usam filtros de métrica sobre os logs (somam as dimensões das métricas EMF). Existe um alarme por rotina do worker que dispara quando nenhuma execução concluiu na janela.                                                                                               |

## 7. Destruir o ambiente

```bash
cd infra/environments/workshop
terraform apply -var deletion_protection=false -var secret_recovery_window_days=0   # remove as proteções
terraform destroy
```

O RDS gera um snapshot final (`kyc-workshop-final`). O ECR precisa estar vazio (apague as imagens). O bucket do state tem `prevent_destroy`; para apagá-lo, remova o bloco `lifecycle` e esvazie o bucket, incluindo as versões antigas.

## 8. Validação feita sem a AWS

- `terraform fmt -check`, `terraform validate` e `terraform test` (planos com provedores simulados, incluindo o caminho `blue_green = false` e `kyc_adapter = "real"`) passam.
- A imagem do backend foi construída e contém `certs/rds-global-bundle.pem`, `dist/scripts/db-bootstrap.js`, `dist/scripts/migrate.js` e `dist/src/entrypoints/worker.js`.

Não foi possível validar sem uma conta AWS: o `apply` real, o blue/green do ECS, as regras do WAF, a entrega de logs do CloudFront no bucket e as permissões do Cognito (`GetTokensFromRefreshToken` com `ALLOW_REFRESH_TOKEN_AUTH` desligado, checagem RT-20 e RT-21 do Build and Test). Esses pontos dependem do primeiro `plan` e `apply` na conta dedicada.
