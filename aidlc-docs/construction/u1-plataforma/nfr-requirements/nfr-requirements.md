# Requisitos não funcionais: U1 Plataforma

Decisões do `u1-plataforma-nfr-requirements-plan.md`: o usuário aceitou as 10 recomendações (todas as respostas foram A, exceto a pergunta 2, com resposta B).

## Escalabilidade

| ID | Requisito | Meta |
|---|---|---|
| U1-NFR-ESC-01 | Volume de projeto | Workshop: dezenas de pessoas e menos de 10 requisições por segundo no pico. Não há números de produção (`vision.md`). |
| U1-NFR-ESC-02 | Capacidade da API | De 2 a 4 tasks, com auto scaling por CPU e por requisições por task. Os gatilhos são definidos no NFR Design. |
| U1-NFR-ESC-03 | Capacidade do worker | 2 tasks fixas, uma por zona. As rotinas usam trava, então mais tasks não aumentam a vazão. |
| U1-NFR-ESC-04 | Banco | Pool de conexões por task com limite [NFR Design], de forma que 4 tasks da API e 2 do worker caibam no limite de conexões da instância do RDS |
| U1-NFR-ESC-05 | Cotas | Documentar as cotas de serviço relevantes (tasks Fargate, regras do WAF, conexões do RDS), com alarme em 80% quando houver métrica (RESILIENCY-09) |

## Desempenho

| ID | Requisito | Meta |
|---|---|---|
| U1-NFR-DES-01 | Tempo de resposta da API, sem as chamadas à Didit e ao Cognito | p95 abaixo de 500 ms e p99 abaixo de 2 s, medidos no ALB e nas métricas da aplicação |
| U1-NFR-DES-02 | `/health` | Responde em menos de 100 ms, sem acessar dependências |
| U1-NFR-DES-03 | `/health/deep` | Responde em menos de 1 s. O timeout da consulta ao PostgreSQL é definido no NFR Design. |
| U1-NFR-DES-04 | Inicialização da task | A task fica pronta para o health check em menos de 30 s, para não atrasar o blue/green |
| U1-NFR-DES-05 | Atraso do outbox | Em operação normal, 95% dos eventos são entregues em menos de 30 s após a criação |

## Disponibilidade e recuperação

| ID | Requisito | Meta |
|---|---|---|
| U1-NFR-DIS-01 | Disponibilidade | 99,9% ao mês, cerca de 43 minutos de indisponibilidade |
| U1-NFR-DIS-02 | RTO e RPO | RTO de 1 h e RPO de 5 min. Restauração do RDS para um ponto no tempo, com backups de 7 dias. |
| U1-NFR-DIS-03 | Várias zonas | API e worker em pelo menos 2 zonas, RDS Multi-AZ e ALB nas 2 zonas (RESILIENCY-08) |
| U1-NFR-DIS-04 | Deploy | Blue/green nativo do ECS: com troca de tráfego na API e sem tráfego no worker. Rollback durante o bake time. |
| U1-NFR-DIS-05 | Health checks | O ALB usa só o `/health`. O `/health/deep` alimenta alarmes (R4). |

## Segurança

| ID | Requisito | Regra |
|---|---|---|
| U1-NFR-SEG-01 | RDS com criptografia em repouso (KMS) e TLS obrigatório nas conexões. O cliente `pg` valida o certificado da AWS. | SECURITY-01 |
| U1-NFR-SEG-02 | Access logs do ALB em bucket S3 criptografado, com acesso público bloqueado e política que recusa conexões sem TLS | SECURITY-01, SECURITY-02 |
| U1-NFR-SEG-03 | Logs JSON com pino. Campos sensíveis ocultos por configuração (`redact`): senha, tokens, código do celular, CPF completo, e-mail, nome e renda. O CPF aparece só mascarado. | SECURITY-03 |
| U1-NFR-SEG-04 | Validação com zod em toda rota. Limite de tamanho do corpo antes do parse [valor no NFR Design]. Consultas sempre parametrizadas via Kysely. | SECURITY-05 |
| U1-NFR-SEG-05 | Roles IAM separadas para as tasks da API e do worker, para a execução das tasks e para o pipeline (OIDC). Nenhum curinga sem exceção documentada. | SECURITY-06 |
| U1-NFR-SEG-06 | Security groups negando tudo por padrão: o ALB recebe 443 da internet, as tasks recebem só do ALB e o RDS recebe só das tasks. Subnets privadas sem internet gateway e VPC endpoints para os serviços AWS usados. | SECURITY-07 |
| U1-NFR-SEG-07 | AWS WAF no ALB, com regras de limite por IP e as regras gerenciadas básicas da AWS. Contadores de negócio (por CPF e por celular) ficam no PostgreSQL. | SECURITY-11 |
| U1-NFR-SEG-08 | Imagem Distroless Node 26 (`gcr.io/distroless/nodejs26-debian13`, variante `nonroot`), fixada por digest. Sem shell e sem usuário root. Erros sem stack trace (R2.4). | SECURITY-09 |
| U1-NFR-SEG-09 | Lock files versionados. Trivy no CI para dependências e imagem, com o build falhando em vulnerabilidades críticas e altas [limiar no NFR Design]. SBOM CycloneDX por build. Dependabot ligado. Nenhuma tag `latest`. | SECURITY-10 |
| U1-NFR-SEG-10 | Nenhum segredo no código, na IaC ou no repositório. Secrets Manager para segredos e SSM para configuração. | SECURITY-12 |
| U1-NFR-SEG-11 | Pipeline com proteção de branch, aprovação obrigatória e mudanças no workflow só por PR revisado | SECURITY-13 |
| U1-NFR-SEG-12 | Logs com retenção mínima de 90 dias. As roles da aplicação não podem apagar log groups. Alarmes de segurança na U1: aumento de 4xx e 5xx, bloqueios do WAF e falha de inicialização por configuração. | SECURITY-14 |
| U1-NFR-SEG-13 | Trava de mock em produção e falha fechada na configuração (R1) | NFR-SEC-12, SECURITY-15 |
| U1-NFR-SEG-14 | App: tokens no Keychain e no Keystore, sem dados pessoais em log do app e chamadas só por HTTPS | MASVS |

## Confiabilidade

| ID | Requisito | Meta |
|---|---|---|
| U1-NFR-CON-01 | Timeouts | Toda chamada externa (Didit, Cognito, Expo, PostgreSQL) tem timeout explícito, com cockatiel e `statement_timeout` (RESILIENCY-10) |
| U1-NFR-CON-02 | Circuit breaker | Didit com circuit breaker. Cognito e Expo com retentativa limitada. Os limites são definidos no NFR Design. |
| U1-NFR-CON-03 | Outbox | Nenhum evento perdido. Entrega pelo menos uma vez, com backoff e estado `FALHOU` com alarme (R5). |
| U1-NFR-CON-04 | Rotinas | Execução única por trava e alarme quando uma rotina fica sem executar além do esperado (R4.4, R6) |
| U1-NFR-CON-05 | Tratador global | Nenhuma rejeição de promessa sem tratamento. O processo registra e encerra de forma controlada em erro fatal, e o ECS sobe outra task (SECURITY-15). |

## Observabilidade

| ID | Requisito | Meta |
|---|---|---|
| U1-NFR-OBS-01 | Logs | JSON com `timestamp`, `level`, `correlationId`, `service` (`api` ou `worker`) e `message`, enviados ao CloudWatch Logs |
| U1-NFR-OBS-02 | Métricas | Latência, taxa de erro, vazão e saturação por serviço. Métricas do outbox (pendentes, idade do mais antigo, falhos) e das rotinas. |
| U1-NFR-OBS-03 | Dashboard | Um dashboard do CloudWatch com a saúde da API, do worker, do RDS e do outbox (RESILIENCY-05) |
| U1-NFR-OBS-04 | Alarmes de resiliência | RDS operando sem a réplica Multi-AZ, falha de backup, API ou worker com menos de 2 tasks, `/health/deep` falhando e outbox atrasado (RESILIENCY-07) |
| U1-NFR-OBS-05 | Traces | Não exigidos. O ID de correlação liga API, outbox e worker. A RESILIENCY-05 não exige traces para este caso. |

## Manutenibilidade

| ID | Requisito | Meta |
|---|---|---|
| U1-NFR-MAN-01 | Qualidade no CI | Lint, typecheck, testes com 80% de cobertura de linhas no backend e em `packages/shared`, `terraform fmt` e `terraform validate` |
| U1-NFR-MAN-02 | Testes baseados em propriedades | fast-check integrado ao Jest. Seed registrada em toda execução e redução automática do contraexemplo ligada (PBT-08). |
| U1-NFR-MAN-03 | Separação dos testes | Testes de exemplo e de propriedades em pastas separadas (PBT-10) |
| U1-NFR-MAN-04 | Migrações | Kysely, sempre compatíveis com a versão anterior, porque blue e green usam o mesmo banco |
| U1-NFR-MAN-05 | Desenvolvimento local | `docker compose up` sobe o PostgreSQL, e o backend roda com adapters de mock sem acesso à AWS |

## Usabilidade

| ID | Requisito | Meta |
|---|---|---|
| U1-NFR-USA-01 | Acessibilidade no workshop | Todo elemento interativo com rótulo de acessibilidade, suporte a VoiceOver e TalkBack, contraste adequado e respeito ao tamanho de fonte do sistema |
| U1-NFR-USA-02 | Meta para produção | WCAG 2.2 nível AA |
| U1-NFR-USA-03 | Mensagens | Erros em pt-br, vindos do `code` do backend, sem detalhes técnicos |
