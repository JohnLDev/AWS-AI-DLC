# Componentes lógicos: U1 Plataforma

| ID | Componente | Onde roda | Função | Integra com |
|---|---|---|---|---|
| LC-01 | WAF | Borda, associado ao ALB | Limite por IP, regras gerenciadas, limite de corpo | ALB, CloudWatch Logs |
| LC-02 | ALB | Subnets públicas, 2 zonas | HTTPS, regra de bloqueio do `/health/deep`, listener de produção e de teste, 2 target groups | ECS da API, WAF, S3 (access logs) |
| LC-03 | Serviço API | ECS Fargate, subnets privadas, 2 a 4 tasks | Express e módulos, publicação da métrica de saúde profunda | ALB, RDS, Cognito, Didit, Secrets Manager, SSM |
| LC-04 | Serviço worker | ECS Fargate, subnets privadas, 2 tasks | Outbox, rotinas com trava, métrica de saúde profunda | RDS, Didit, Expo, Secrets Manager, SSM |
| LC-05 | Pool de conexões | Dentro de cada task | Até 10 conexões na API e 5 no worker, TLS com verificação do certificado e `statement_timeout` de 2 s | RDS |
| LC-06 | Conexões de trava | Dentro do worker | 1 conexão dedicada por rotina com advisory lock | RDS |
| LC-07 | Políticas de resiliência | Dentro dos adapters | Timeout, retentativa e circuit breaker com cockatiel | Didit, Cognito, Expo |
| LC-08 | Outbox | Tabela no RDS e dispatcher no worker | Eventos gravados na transação e entregues com backoff | Módulos de domínio, `notification` |
| LC-09 | Contadores de taxa de negócio | Tabelas no RDS | Limites por CPF e por celular (U2 e U4) | Módulos `registration` e `auth` |
| LC-10 | Configuração | SSM Parameter Store e Secrets Manager | Sinalizadores, tempos e segredos por ambiente, com trava de mock | API, worker |
| LC-11 | Observabilidade | CloudWatch (Logs, Metrics, Dashboard, Alarms) e EventBridge para eventos do RDS | Logs JSON por 90 dias, métricas da aplicação em Embedded Metric Format, alarmes | SNS |
| LC-12 | Notificação de alarmes | Tópico SNS com assinatura por e-mail | Entrega dos alarmes ao time | Processo de incidentes |
| LC-13 | Pipeline | GitHub Actions com OIDC | PR (lint, testes, Trivy, SBOM, Terraform validate), migrações, deploy blue/green | ECR, ECS, Terraform state (S3) |

## Fluxo de uma requisição com os componentes

```mermaid
flowchart LR
    App["App"] --> WAF["LC-01 WAF"]
    WAF --> ALB["LC-02 ALB"]
    ALB --> API["LC-03 API"]
    API --> POOL["LC-05 Pool"]
    POOL --> RDS[("RDS")]
    API --> RES["LC-07 Resiliência"]
    RES --> EXT["Didit e Cognito"]
    API -->|"transação"| OUT["LC-08 Outbox"]
    OUT --> RDS
    WRK["LC-04 Worker"] --> OUT
    WRK --> LOCK["LC-06 Travas"]
    LOCK --> RDS
    WRK --> RES2["LC-07 Resiliência"]
    RES2 --> EXP["Expo e Didit"]
    API --> OBS["LC-11 CloudWatch"]
    WRK --> OBS
    OBS --> SNS["LC-12 SNS e-mail"]
```

### Text Alternative

```
App -> WAF -> ALB -> API -> Pool -> RDS
API -> políticas de resiliência -> Didit e Cognito
API grava o evento no outbox (RDS) na mesma transação
Worker -> outbox e travas (RDS) -> políticas de resiliência -> Expo e Didit
API e worker -> CloudWatch -> alarmes -> SNS (e-mail)
```
