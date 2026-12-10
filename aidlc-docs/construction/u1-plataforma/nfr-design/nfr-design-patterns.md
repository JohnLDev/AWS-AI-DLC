# Padrões de NFR: U1 Plataforma

Decisões do `u1-plataforma-nfr-design-plan.md`: perguntas 1, 2, 4, 5, 6, 7 e 8 com a opção A. Pergunta 3 com a opção B, e o restante dela como na opção A (F1). Pergunta 9 com a opção A.

Os limites de alarme marcados como "inicial" são pontos de partida. O time ajusta esses valores depois de observar o uso real.

---

## 1. Resiliência

### 1.1 Timeouts e circuit breaker (RESILIENCY-10)

| Dependência | Timeout | Novas tentativas | Circuit breaker |
|---|---|---|---|
| Didit (API e consulta) | 10 s | Nenhuma no caminho da requisição. A consulta periódica tenta de novo na próxima execução. | Abre depois de 10 falhas seguidas e testa de novo depois de 30 s |
| Cognito | 5 s | Até 2, só para erro temporário (5xx, timeout, limite de taxa), com espera crescente | Não |
| Expo Push | 5 s | Até 2 dentro da tentativa, mais o backoff do outbox | Não |
| PostgreSQL (consultas) | `statement_timeout` de 2 s | Não. O erro sobe para o tratador. | Não |
| `/health/deep` (consulta) | 500 ms | Não | Não |
| Cliente HTTP do app | 15 s, maior que o timeout da Didit somado à resposta da API | Renovação única em 401 (R9) | Não |

- **Implementação:** as políticas usam cockatiel, com timeout, retentativa e circuit breaker combinados. Cada adapter externo cria a sua política no módulo dono (`kyc`, `auth`, `notification`).
- **Circuit breaker aberto:** a chamada falha na hora com `code: PROVIDER_UNAVAILABLE`, sem esperar. A mudança de estado do breaker é registrada como evento de log e métrica, e gera alarme.
- **Efeito no desempenho:** as rotas que chamam a Didit podem levar até 10 s. Elas ficam fora da meta de p95 de 500 ms (U1-NFR-DES-01), e o app mostra carregamento nelas.

### 1.2 Outbox transacional

| Parâmetro | Valor |
|---|---|
| Lote | 20 eventos |
| Intervalo de busca | 1 s quando o último lote veio cheio, 5 s quando a fila está vazia |
| Seleção | `SELECT ... WHERE status = 'PENDENTE' AND next_attempt_at <= now() ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED` |
| Espera entre tentativas | `5 s × 2^(attempts−1)`, com jitter de ±20% |
| Limite | 10 tentativas, cerca de 85 minutos ao todo. Depois disso, o evento vai para `FALHOU`. |
| Ordem por conta | Um evento de uma conta só é entregue quando não há evento mais antigo da mesma conta em `PENDENTE` (R5.7) |
| Retenção | Eventos `ENTREGUE` e `FALHOU` mantidos sem prazo (R5.4) |

### 1.3 Execução única das rotinas

- **Trava:** `pg_try_advisory_lock(chave_da_rotina)` numa conexão dedicada, fora do pool. Se a task cair, a conexão fecha e o PostgreSQL libera a trava.
- **Duração máxima:** cada rotina tem um timeout total (`KycReconciliationJob` 4 min, `MockReviewResolverJob` 30 s, `DraftCleanupJob` 2 min). Ao vencer, a rotina é cancelada e a trava é liberada com `pg_advisory_unlock`.
- **Concorrência:** a task que não pega a trava registra `PULADA_SEM_TRAVA` e espera o próximo intervalo.

### 1.4 Health checks

| Check | Uso | Comportamento |
|---|---|---|
| `/health` | Target group do ALB (intervalo de 10 s, 2 sucessos para saudável, 3 falhas para não saudável) | Responde 200 sem acessar dependências |
| `/health/deep` | Uso interno. Uma regra do ALB devolve 404 para chamadas externas. | `SELECT 1` com timeout de 500 ms |
| Métrica de saúde profunda | A API e o worker publicam a cada 60 s o resultado do teste do PostgreSQL | Alarme quando falha 3 vezes seguidas |
| Monitoramento sintético | Não usado no workshop | Pode entrar depois com CloudWatch Synthetics no `/health` (RESILIENCY-06, recomendação "SHOULD") |

### 1.5 Deploy blue/green

| Serviço | Estratégia | Bake time | Rollback |
|---|---|---|---|
| API | Blue/green nativo do ECS, com troca de todo o tráfego no ALB | 10 min | Automático se disparar o alarme de deploy (5xx da versão nova ou alvos não saudáveis). Depois do bake, o rollback é um novo deploy da versão anterior. |
| Worker | Blue/green sem tráfego (troca das tasks) | 10 min | Automático se disparar o alarme de rotinas ou o de outbox atrasado |

- **Migrações:** rodam antes do deploy, num passo do pipeline, e precisam ser compatíveis com a versão em execução. Uma migração que remove coluna só entra num deploy posterior, quando nenhuma versão usa mais a coluna (expand e contract).

---

## 2. Escalabilidade e desempenho

| Item | Valor |
|---|---|
| Auto scaling da API | Mínimo 2 e máximo 4 tasks. Target tracking em CPU a 60% e em `ALBRequestCountPerTarget` a 100 por minuto (inicial). 60 s para subir, 300 s para descer. |
| Worker | 2 tasks fixas, uma por zona |
| Pool do PostgreSQL | Até 10 conexões por task da API e 5 por task do worker, mais 1 dedicada por rotina com trava. Pior caso: 4 × 10 + 2 × (5 + 4) = **58 conexões**. A instância do RDS precisa comportar isso com folga (Infrastructure Design). |
| Inicialização | Conexões abertas de forma preguiçosa. O `/health` responde assim que o Express sobe (U1-NFR-DES-04). |
| Corpo da requisição | Limite de 100 KB em `express.json`, aplicado antes do parse |

---

## 3. Segurança

### 3.1 Borda (WAF no ALB)

| Regra | Ação |
|---|---|
| Limite por IP: 300 requisições em 5 minutos | Bloqueia e responde 429 |
| AWS Managed Rules: Core Rule Set | Bloqueia |
| AWS Managed Rules: Known Bad Inputs | Bloqueia |
| Corpo acima de 100 KB, já na borda | Bloqueia |

- **Logs do WAF:** vão para o CloudWatch Logs com 90 dias de retenção. Os campos sensíveis, como o cabeçalho `Authorization`, ficam ocultos.

### 3.2 Aplicação
- **Rotas fechadas por padrão:** a rota precisa declarar explicitamente que é pública.
- **Validação:** zod em toda rota.
- **Banco:** Kysely com parâmetros, sem SQL concatenado.
- **Logs:** a configuração `redact` do pino oculta `password`, `*.token`, `refreshToken`, `accessToken`, `code`, `cpf`, `email`, `fullName`, `monthlyIncome`, `phone` e `authorization`.
- **Erros:** respostas genéricas, com o detalhe só no log (R2.4).

### 3.3 Cadeia de suprimentos
- **Trivy:** falha o build em vulnerabilidades CRITICAL ou HIGH que já tenham correção. As que não têm correção ficam em `.trivyignore`, com justificativa e data de revisão.
- **SBOM:** um arquivo CycloneDX por build, guardado como artefato do pipeline.
- **Dependabot:** semanal, para npm, GitHub Actions e Docker.
- **Imagens:** fixadas por digest. As actions do GitHub ficam fixadas por SHA do commit.

---

## 4. Observabilidade e alarmes

Todos os alarmes publicam num **tópico SNS** com assinatura por e-mail do time (pergunta 9).

| Alarme | Condição (inicial) | Severidade |
|---|---|---|
| Deploy da API | `HTTPCode_Target_5XX_Count` da versão nova acima de 10 em 1 minuto, ou alvos não saudáveis acima de 0 por 2 minutos, durante o bake | SEV2 (dispara o rollback) |
| Erros 5xx | Taxa de 5xx acima de 5% por 5 minutos | SEV1 |
| Latência | p95 acima de 500 ms por 10 minutos | SEV3 |
| Tasks abaixo do mínimo | API ou worker com menos de 2 tasks rodando por 5 minutos | SEV2 |
| Saúde profunda | Teste do PostgreSQL falhando 3 vezes seguidas | SEV1 |
| RDS | Eventos de failover, de falha de backup e de Multi-AZ degradado (EventBridge para SNS) | SEV2 |
| RDS conexões | `DatabaseConnections` acima de 80% do máximo | SEV3 |
| Outbox atrasado | Evento pendente mais antigo com mais de 5 minutos | SEV2 |
| Outbox falho | Qualquer evento em `FALHOU` | SEV2 |
| Rotina parada | `KycReconciliationJob` sem execução bem-sucedida em 3 intervalos | SEV2 |
| Circuit breaker | Breaker da Didit aberto | SEV2 |
| WAF | Requisições bloqueadas acima de 5 vezes a média da última hora | SEV3 |
| Inicialização recusada | Log com `CONFIG_STARTUP_REFUSED` | SEV1 |

- **Dashboard:** um dashboard no CloudWatch com 4 seções: API (latência, erros, vazão e tasks), worker (rotinas e outbox), RDS (CPU, conexões e armazenamento) e borda (ALB e WAF).
- **Retenção:** logs com 90 dias. As roles das tasks só têm `logs:CreateLogStream` e `logs:PutLogEvents` nos próprios log groups.

---

## 5. Conformidade das extensões

| Regra | Situação |
|---|---|
| SECURITY-01, 02, 03, 05, 07, 09, 10, 11, 14, 15 | Conforme no design. O mapeamento de rede e criptografia é detalhado no Infrastructure Design. |
| SECURITY-06, 12, 13 | Conforme no design (roles separadas, segredos, pipeline protegido) |
| SECURITY-04 | N/A, porque a API não serve HTML |
| SECURITY-08 | Conforme no design (rotas fechadas por padrão e JWT na U2) |
| RESILIENCY-03, 13, 14, 15 | Conforme. Ver `operations-processes.md`. |
| RESILIENCY-05, 06, 07, 09, 10 | Conforme. O monitoramento sintético não é usado no workshop, com justificativa. |
| RESILIENCY-08, 11, 12 | Conforme no design. O detalhe fica no Infrastructure Design. |
| PBT-08 | Conforme no design. A seed é registrada e a redução automática do contraexemplo fica ligada, como na U1-NFR-MAN-02. |
| Demais PBT | N/A nesta etapa |
