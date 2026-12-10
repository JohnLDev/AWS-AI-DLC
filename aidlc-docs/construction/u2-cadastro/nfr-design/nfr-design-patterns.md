# Padrões de NFR: U2 Cadastro e credenciais

Decisões do `u2-cadastro-nfr-design-plan.md`: o usuário aceitou as recomendações. A pergunta 1 ficou com a opção B, e as perguntas 2 a 5 com a opção A. Os padrões da U1 (outbox, travas, cockatiel, health checks, blue/green e alarmes por SNS) continuam valendo.

---

## 1. IP do cliente para os limites por IP (pergunta 1, B)

| Ambiente | Origem do IP |
|---|---|
| AWS (U1b) | Cabeçalho `CloudFront-Viewer-Address`, no formato `IP:porta`, que o CloudFront preenche e que o cliente não consegue forjar. A política de cabeçalhos de origem do CloudFront precisa incluir esse cabeçalho (registrado para a U1b). |
| `local` | IP da conexão TCP (`req.socket.remoteAddress`) |

- **Configuração:** `CLIENT_IP_SOURCE=cloudfront` ou `socket`. O padrão é `socket`, e `cloudfront` só vale com `CONFIG_SOURCE=aws`.
- **Ordem de confiança:** o cabeçalho só é confiável porque o ALB aceita apenas tráfego do CloudFront (U1b: prefix list do CloudFront mais o cabeçalho secreto conferido na listener rule).
- **Falha fechada (SECURITY-15):** em modo `cloudfront`, se o cabeçalho estiver ausente ou inválido, a requisição recebe `400 VALIDATION_FAILED` em vez de usar um IP genérico. Um IP genérico colocaria todos no mesmo limite.
- **IPv6:** os limites usam o prefixo `/64`, porque um único cliente IPv6 pode trocar de endereço dentro do próprio `/64`.
- **Alternativa registrada:** se a política de cabeçalhos não for configurada na U1b, usar `TRUST_PROXY_HOPS=2` com o `X-Forwarded-For` (opção A da pergunta 1).

## 2. Limites de taxa

- **Algoritmo:** janela fixa no PostgreSQL (E7), com incremento atômico.

  ```sql
  INSERT INTO rate_limit_counters (bucket, subject_hash, window_start, count) VALUES ($1, $2, $3, 1)
  ON CONFLICT (bucket, subject_hash, window_start) DO UPDATE SET count = rate_limit_counters.count + 1
  RETURNING count
  ```

  Se `count` passar do limite, a resposta é `429 RATE_LIMITED`, e `retryAt` é o fim da janela.
- **Identificação:** `subject_hash = HMAC-SHA256(RATE_LIMIT_PEPPER, bucket + ':' + valor)`. O valor é o IP, o CPF, o celular ou o ID do rascunho, e nunca é guardado em texto.
- **CPFs diferentes por IP (R-RL-02):** guarda-se um marcador por par IP e CPF na janela (`bucket = cpf-seen:ip`, assunto `IP + CPF`). Só um par novo incrementa o contador `cpf-distinct:ip`, então consultar o mesmo CPF várias vezes não gasta o limite.
- **Banco indisponível:** se a contagem falhar, a requisição falha junto (falha fechada), porque essas rotas já dependem do banco para funcionar.
- **Limpeza:** o `RateLimitCleanupJob` apaga, a cada hora, as janelas encerradas há mais de 1 hora.

## 3. Intenção de identidade (pergunta 2, A)

```
Criação da conta (S1):
1. INSERT identity_intents (account_id, created_at)      -- transação curta, confirmada antes do passo 2
2. Cognito: criar o usuário (username = account_id)
3. Transação: conta + histórico + aceites + rascunho concluído + DELETE identity_intents(account_id)
4. Se o passo 3 falhar: compensação imediata (deleteUser). Se ela der certo, DELETE identity_intents.

IdentityReconcileJob (worker, a cada 5 min, trava da U1, timeout de 2 min):
- Seleciona as intenções com mais de 15 minutos e sem conta correspondente.
- Para cada uma, chama deleteUser no Cognito e depois apaga a intenção.
  Um usuário que já não existe conta como sucesso (operação idempotente).
- Se falhar, a intenção fica para a próxima execução. Depois de 3 execuções com falha,
  a rotina registra IDENTITY_ORPHANED e emite a métrica do alarme.
```

- **Intenção com conta:** se existir intenção e também existir a conta, a falha aconteceu entre o commit e a limpeza. A intenção é só apagada e o usuário é mantido.
- **Tabela:** `identity_intents` guarda só UUIDs e horários, sem dados pessoais.

## 4. Circuit breaker da Pwned Passwords (pergunta 3, A)

| Parâmetro | Valor |
|---|---|
| Timeout por chamada | 2 s |
| Novas tentativas | Nenhuma |
| Breaker | Abre depois de 5 falhas seguidas e testa de novo depois de 60 s |
| Breaker aberto | A checagem é pulada na hora, o log `PWNED_CHECK_UNAVAILABLE` é registrado com o motivo `CIRCUIT_OPEN`, a métrica `PwnedCheckSkipped` é emitida e o cadastro segue |
| Requisição | `GET https://api.pwnedpasswords.com/range/{5 primeiros caracteres hex do SHA-1, em maiúsculas}`, com `Add-Padding: true` e `User-Agent: kyc-onboarding` |
| Resposta | Comparação do sufixo do hash. Linhas com contagem 0 são enchimento e são ignoradas. |

Cada task tem o próprio breaker. Com 2 a 4 tasks, isso é aceitável.

## 5. Imutabilidade no banco (pergunta 5, A)

```sql
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege'; END $$;

-- para consent_records, consent_documents e account_status_history:
CREATE TRIGGER <t>_no_update_delete BEFORE UPDATE OR DELETE ON <t> FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER <t>_no_truncate BEFORE TRUNCATE ON <t> FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
```

- **Exceção em `consent_documents`:** a coluna `is_current` precisa mudar quando uma nova versão é publicada. Para isso, a versão vigente fica numa tabela separada, `consent_document_current (document_type PK, version)`, que pode ser atualizada. Os documentos em si continuam só de inserção.
- **Roles (U1b):**
  - `kyc_migrator` é a dona das tabelas e roda as migrações.
  - `kyc_app` tem só `SELECT` e `INSERT` nessas tabelas e não pode desligar gatilhos.
  - No `local`, uma única role é aceitável. Os gatilhos são testados na integração.

## 6. Rotinas novas no worker

| Rotina | Intervalo | Timeout | Trava (chave) | Histórias |
|---|---|---|---|---|
| `DraftCleanupJob` | 1 h | 2 min | 2001 | CAD-05, R-DRF-04 |
| `RateLimitCleanupJob` | 1 h | 2 min | 2002 | R-RL |
| `IdentityReconcileJob` | 5 min | 2 min | 2003 | CRED-04 |

Todas apagam em lotes de 500 linhas por transação, para não segurar travas por muito tempo.

## 7. Alarmes da U2 (pergunta 4, A)

Todos são enviados ao tópico SNS da U1 por e-mail. Os limites são iniciais.

| Alarme | Métrica e condição | Severidade |
|---|---|---|
| Enumeração de CPF | `RateLimited{Limit=cpf-distinct:ip}` acima de 50 em 1 h | SEV3 |
| Erros na criação de conta | 5xx em `POST /v1/accounts` acima de 10% em 15 min | SEV2 |
| Usuário órfão | `IdentityOrphaned` acima de 0 | SEV2 |
| Pwned Passwords fora | `PwnedCheckSkipped{Reason=CIRCUIT_OPEN}` em 10 períodos seguidos de 1 min | SEV3 |
| Força bruta no código | `PhoneCodeTooManyAttempts` acima de 20 em 1 h | SEV3 |
| Limpeza de rascunhos parada | `JobRun{Job=DraftCleanupJob,Outcome=OK}` igual a 0 em 3 h | SEV3 (LGPD) |

## 8. Desempenho

| Rota | Orçamento do p95 |
|---|---|
| `POST /v1/accounts` | Abaixo de 3 s: Cognito para criar (~400 ms), banco (~50 ms), Cognito para autenticar (~400 ms) e Pwned Passwords (~300 ms, ou 0 com o breaker aberto). O scrypt só roda no mock. |
| `POST /v1/password-checks` | Abaixo de 1,5 s, dominado pela Pwned Passwords |
| Demais | Abaixo de 500 ms, com uma ou duas consultas indexadas por rota |

**Índices novos:**
- `accounts(cpf)` único
- `registration_drafts(token_hash)` único
- `registration_drafts(expires_at)`
- `phone_verification_codes(draft_id, created_at)`
- `identity_intents(created_at)`

## 9. Conformidade das extensões

| Regra | Situação |
|---|---|
| SECURITY-03, 05, 08, 11, 12, 13, 14, 15 | Conforme no design. IP não forjável, contadores com HMAC, imutabilidade com gatilhos e roles, falha fechada no IP, alarmes de abuso. |
| SECURITY-06 | Roles de banco com privilégio mínimo, configuradas na U1b |
| RESILIENCY-05, 07 | Conforme. Métricas e alarmes novos, alarme de rotina parada. |
| RESILIENCY-10 | Conforme. Breaker da Pwned Passwords, falha da checagem sem bloquear o cadastro, conciliação de identidades. |
| RESILIENCY-13 | Conforme. Runbooks novos em `operations-addendum.md`. |
| PBT-06 | Os limites de taxa e o ciclo de vida da intenção de identidade são candidatos a testes stateful na Code Generation |
