# Padrões de NFR: U3 KYC e notificação

Decisões do `u3-kyc-nfr-design-plan.md`: o usuário aceitou as 5 recomendações (todas as respostas foram A) e as 12 decisões assumidas. Os padrões da U1 e da U2 (outbox, travas de rotina, `cockatiel`, limitador de taxa em PostgreSQL, IP do cliente, alarmes por SNS) continuam valendo. As regras `R-xxx` estão em `u3-kyc/functional-design/business-rules.md`.

---

## 1. Corpo bruto do webhook (pergunta 1, A)

O `express.json` global roda antes das rotas e entrega só o objeto. A rota do webhook precisa dos bytes exatos (assinatura `X-Signature`) e de um limite de 1 MB.

- **Opção do app:** `createHttpApp` ganha `rawBodyRoutes: [{ path: '/v1/webhooks/didit', limitBytes: 1_048_576 }]`.
- **Montagem:** para cada rota listada, o app registra `express.raw({ type: '*/*', limit })` **antes** do `express.json` global, restrito àquele caminho. O `body-parser` marca a requisição como lida, e o `express.json` não a processa de novo. Nenhuma outra rota guarda o corpo bruto, e o limite de 100 KB das demais não muda.
- **Handler:** recebe `req.body` como `Buffer`. Corpo vazio ou maior que o limite: `400` e `413` do tratador de erros da U1.
- **Guarda de configuração:** a rota continua sendo uma `RouteDefinition` pública com o motivo "autenticada por HMAC da Didit" (a U1 recusa rotas públicas sem motivo). Um teste confere que a rota listada em `rawBodyRoutes` existe, para que uma troca de caminho não deixe o webhook sem corpo bruto.

## 2. Verificação do webhook

Função pura `verifyDiditWebhook({ rawBody, headers, now, secret })`, sem rede e sem banco, então testável por propriedades (PBT-02). Ordem fixa, e a primeira falha encerra:

```
1. Timestamp   X-Timestamp inteiro (segundos), |now - ts| <= 300        -> STALE_TIMESTAMP (401)
2. Assinatura  candidatos = [X-Signature-V2, X-Signature-V2-Previous,
                             X-Signature,    X-Signature-Previous] (os presentes)
               esperados  = [HMAC(secret, canonical(JSON.parse(raw))),   -- para os V2
                             HMAC(secret, raw)]                          -- para os X-Signature
               confere cada candidato com o esperado do seu tipo           -> INVALID_SIGNATURE (401)
3. Corpo       schema zod do WebhookEnvelope                              -> INVALID_BODY (400)
```

- **JSON canônico:** objetos com chaves em ordem crescente de `Object.keys().sort()` (unidades UTF-16, a ordem da amostra da documentação da Didit), em todos os níveis, sem espaços, strings como o `JSON.stringify` do Node as escreve (Unicode preservado, só o necessário escapado), números como o `JSON.stringify` escreve. Arrays mantêm a ordem. Função própria, com vetores de teste.
- **Leitura antes da assinatura:** o `JSON.parse` do passo 2 acontece antes de conferir a assinatura, porque o V2 depende do objeto. Corpo que não é JSON falha no passo 2 como `INVALID_SIGNATURE`, para não revelar o motivo.
- **Tempo constante, sem saída antecipada:** cada candidato é comparado com `timingSafeEqual`, depois de conferir o tamanho. A função calcula **todas** as comparações e só então decide, para o tempo não revelar qual cabeçalho confere.
- **Risco aceito e mitigado:** se a canonicalização de um número ou de um texto diferir da usada pela Didit, o V2 deixa de conferir. O `X-Signature` sobre os bytes brutos cobre esse caso, e o script de fumaça e o Build and Test conferem o formato real.
- **Nunca aceita** só `X-Signature-Simple` (R-WHK-04).
- **Falha:** o log leva só o motivo (`STALE_TIMESTAMP`, `INVALID_SIGNATURE` ou `INVALID_BODY`) e a origem, com amostragem (seção 8).

## 3. Coordenação entre webhook, consulta periódica e rotina do mock (decisão 1)

Todo caminho que muda status usa a mesma função de aplicação da decisão (F-U3-5), numa **transação curta**:

```
BEGIN                                           -- READ COMMITTED
  SELECT ... FROM accounts WHERE id = $1 FOR UPDATE            -- 1º: a conta
  INSERT INTO kyc_processed_events (event_id, ...)             -- unicidade = idempotência
  SELECT ... FROM kyc_sessions WHERE id = $2 FOR UPDATE        -- 2º: a sessão
  UPDATE accounts / INSERT account_status_history / UPDATE kyc_sessions / INSERT outbox_events
COMMIT
```

- **Ordem de bloqueio sempre conta e depois sessão**, em qualquer caminho, o que evita impasse entre o webhook e a rotina.
- **Seleção das candidatas da consulta:** `SELECT id FROM kyc_sessions WHERE <R-REC-01 a 03> ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED`, numa transação própria só para ler e liberar. Depois, **uma sessão por transação**. Assim a rotina não espera uma sessão que o webhook está tratando e uma falha de uma sessão não desfaz as outras. A chamada à Didit nunca acontece com uma transação aberta.
- **Resultado da corrida:** webhook e consulta com o mesmo resultado geram uma transição, porque o segundo encontra o mesmo status (`NO_CHANGE`, R-STS-02).
- **Nova tentativa e início de sessão simultâneos:** ambos bloqueiam a conta primeiro, então o contador de tentativas e a sessão ativa não ficam inconsistentes. O índice único parcial é a rede de segurança.

## 4. Idempotência do evento (decisão 2)

- O `INSERT` do `event_id` em `kyc_processed_events` fica **na mesma transação** da decisão.
- Violação de unicidade: o evento já foi tratado, e a resposta é `200` sem efeito. A transação inteira é desfeita sem erro.
- Falha de qualquer outra gravação: desfaz tudo, inclusive o `event_id`, e o webhook responde `500` para a Didit repetir.
- Eventos sintéticos (`poll:...` e `mock:...`) seguem a mesma regra, então a consulta repetida do mesmo status não gera ruído no histórico.

## 5. Resiliência das chamadas externas (U3-NFR-CON-01 a 03)

Cada processo (API e worker) cria o próprio conjunto de políticas com `cockatiel`, como na Pwned Passwords da U2.

| Política | Didit, criar sessão | Didit, ler decisão | Expo Push |
|---|---|---|---|
| Timeout | 8 s | 8 s | 5 s |
| Repetição | nenhuma | até 2, recuo exponencial com variação | nenhuma na chamada (o outbox repete) |
| Breaker | 5 falhas em 60 s, meia-abertura depois de 30 s | o mesmo da Didit | 5 falhas em 60 s, meia-abertura depois de 30 s |
| Erros que **não** contam para o breaker | `401`, `403`, `402`, resposta `4xx` do cliente | os mesmos | `DeviceNotRegistered` e `4xx` do cliente |

**Classes de falha da Didit** (pergunta 5, A):

| Classe | Exemplos | Efeito |
|---|---|---|
| Indisponível | Timeout, erro de rede, `5xx`, `429` | Conta para o breaker. Início de sessão: `503 PROVIDER_UNAVAILABLE` (com `retryAt` se houver `Retry-After`). Métrica `KycProviderUnavailable` com o breaker aberto. |
| Credencial ou crédito | `401`, `403`, `402` | **Não** conta para o breaker. Início de sessão: `503 PROVIDER_UNAVAILABLE` (a pessoa não vê o motivo). Métrica `KycProviderAuthFailed` e log do status HTTP, sem a chave. A consulta periódica pula a execução. |
| Resposta inesperada | Corpo fora do formato | Conta como falha de provedor, com log do campo que faltou |

**Comportamento degradado** (RESILIENCY-10): Didit fora, pessoa tenta de novo; push fora, o status continua certo e o app mostra o resultado na abertura; webhook perdido, consulta periódica cobre.

## 6. Limites de taxa (U3-NFR-SEG-11, pergunta 4, A)

Todos no limitador da U2 (`rate_limit_counters`, janela fixa, HMAC do assunto, incremento atômico).

| Bucket | Limite | Assunto |
|---|---|---|
| `kyc-session:account` | 5 por hora | conta |
| `kyc-sdk-done:account` | 20 por hora | conta |
| `push-token:account` | 20 por hora | conta |
| `kyc-retry:account` | 5 por hora | conta |
| `account-read:account` | 120 por minuto | conta |
| `webhook:origin` | 600 por minuto | origem |

- A janela de 1 minuto exige uma limpeza mais frequente: o `RateLimitCleanupJob` da U2 (a cada hora) já apaga janelas de mais de 2 horas, o que cobre as de minuto.
- **Falha do banco na contagem:** falha fechada (a rota já depende do banco), como na U2.
- **Custo da rota de leitura:** uma gravação extra por chamada de `GET /v1/accounts/me`, cerca de 10 por segundo no volume assumido (U3-NFR-DES-06).

## 7. Métricas e alarmes

### Alarmes (pergunta 2, A)

Todos vão ao tópico SNS da U1 por e-mail.

| Alarme | Condição | Severidade |
|---|---|---|
| Webhooks rejeitados | `WebhookRejected` acima de 10 em 5 min | SEV2 |
| Transição proibida | `InvalidTransition` acima de 0 em 15 min | SEV2 |
| Resultado atrasado | `KycResultOverdue` acima de 0 em 1 h | SEV3 |
| Didit com breaker aberto | `KycProviderUnavailable` em 5 períodos seguidos de 1 min | SEV2 |
| Credencial da Didit recusada | `KycProviderAuthFailed` acima de 0 em 5 min | SEV2 |
| Falha de push | `PushFailed` acima de 20% dos envios em 30 min, com pelo menos 10 envios | SEV3 |
| Erros no webhook | respostas 5xx de `POST /v1/webhooks/didit` acima de 5% em 15 min | SEV2 |
| Rotina de consulta parada | `JobRun{Job=KycReconciliationJob,Outcome=OK}` igual a 0 em 30 min | SEV3 |
| Limpeza de eventos parada | `JobRun{Job=KycEventCleanupJob,Outcome=OK}` igual a 0 em 3 h | SEV3 |

### Métricas de negócio (pergunta 3, A)

Formato EMF da U1, namespace `KycOnboarding`, **sem dimensão de conta, CPF ou token**.

| Métrica | Dimensões | Quando |
|---|---|---|
| `KycSessionStarted` | `Provider` | Sessão criada |
| `KycSdkCompleted` | | Aviso de conclusão recebido |
| `KycDecision` | `Decision`, `Origin` | Transição de status aplicada |
| `KycTimeToDecisionSeconds` | `Decision` | Da conclusão do SDK até a decisão final (APROVADA ou NEGADA). Entra no mesmo evento do `KycDecision`. |
| `KycRetryRequested` | | Nova tentativa aceita |
| `KycSessionEnded` | `ProviderStatus` | `Abandoned` ou `Expired` |

O dashboard do CloudWatch (U1b) ganha uma seção "KYC": funil (iniciadas, SDK concluído, decisão), distribuição de decisões por origem, tempo até a decisão (p50 e p95) e as falhas do provedor.

## 8. Segurança operacional

- **Logs do webhook** (decisão 5): no máximo 1 linha por motivo a cada 10 segundos por origem. O resto só soma na métrica. Sem corpo, assinatura, segredo ou `session_token`.
- **Campos ocultos** (U3-NFR-SEG-05): a lista do pino ganha `x-api-key`, `x-signature`, `x-signature-v2`, as variantes `-previous`, `session_token`, `sessionToken`, `DIDIT_API_KEY` e `DIDIT_WEBHOOK_SECRET`. O token do Expo e o `provider_session_id` saem mascarados (os 4 últimos caracteres).
- **`DIDIT_BASE_URL`** (decisão 6): validado na inicialização. Só `https`, e fora de `local` e `workshop` só o domínio `verification.didit.me`. Assim, um valor errado não leva a API key a outro destino.
- **Origem do webhook:** o IP vem do `CloudFront-Viewer-Address` (U2). Sem lista de IPs (U3-NFR-SEG-02).
- **Credenciais:** carregadas pelo `loadConfig` da U1 (variáveis de ambiente no `local`, SSM e Secrets Manager na AWS). O worker precisa da API key e do `workflow_id`. A API precisa também do segredo do webhook.
- **Respostas genéricas:** o webhook nunca devolve o motivo da recusa nem o resultado do processamento (R-WHK-10).

## 9. Rotinas do worker

| Rotina | Intervalo | Timeout | Trava (chave) | Histórias |
|---|---|---|---|---|
| `KycReconciliationJob` | `KYC_POLL_INTERVAL_SECONDS` (5 min em produção, 30 s nos testes) | 2 min | 2004 | KYC-04 |
| `MockReviewResolverJob` (só com o mock ativo) | `KYC_MOCK_RESOLVER_INTERVAL_SECONDS` (15 s) | 1 min | 2005 | KYC-06 |
| `KycEventCleanupJob` | 1 h | 2 min | 2006 | LGPD |

- As rotinas respeitam o cancelamento por sinal: ao vencer o timeout, a rotina para entre sessões, nunca no meio de uma transação.
- A `KycEventCleanupJob` apaga em lotes de 500 por transação os eventos com mais de 90 dias.
- O `OutboxDispatcher` da U1 recebe o consumidor `AccountStatusChanged` (módulo `notification`), com entrega em ordem por conta.

## 10. Push

- **Consumidor:** registrado no worker para o tipo `AccountStatusChanged`. Decide pelo `from` e `to` do payload (R-PSH-05). Busca o token pela conta, monta a mensagem fixa e chama o `PushSender`.
- **Tratamento do resultado:** `SENT` conclui o evento. `DEVICE_NOT_REGISTERED` apaga o token e conclui. Qualquer outro erro relança, e o outbox repete com recuo, até 10 tentativas, e depois marca `FALHOU` (RB-06 da U1).
- **Um envio por evento** (decisão 9), sem lotes.
- **`ADAPTER_PUSH=mock`:** registra em log que enviaria. O mock cobre os testes e o ambiente local sem projeto do Expo.
- **Duplicidade possível:** se a confirmação do Expo se perder depois do envio, o outbox repete e a pessoa pode receber o aviso duas vezes. Aceito, porque o texto é fixo e não leva dado.

## 11. App

- **Polling da espera:** consulta a cada 5 s por 3 min. Com falha de rede, usa recuo de 5, 10, 20 e 30 s (teto) dentro da mesma janela, e mostra a mensagem de rede sem esconder a tela (decisão 8).
- **Prazo da nova tentativa:** o app mostra o `retryAvailableAt` do servidor e nunca calcula o prazo com o relógio do aparelho (decisão 7).
- **Push sem projeto do Expo, em simulador ou com permissão negada:** o fluxo segue sem registrar token (R-APP-06).
- **Mock:** com `provider: "mock"` o app não abre o SDK nativo (R-APP-02).

## 12. Desempenho

| Rota ou rotina | Orçamento do p95 |
|---|---|
| `GET /v1/accounts/me` (meta 300 ms) | Limite de taxa (1 gravação, ~5 ms), conta por chave primária (~3 ms), sessão ativa por índice parcial (~3 ms), última negação por `(account_id, occurred_at)` quando `NEGADA` (~5 ms), serialização. Cerca de 50 ms com folga ampla. |
| `POST /v1/webhooks/didit` (meta 1 s) | Verificação (HMAC e JSON canônico de poucos KB, menos de 5 ms), transação com 5 gravações (~40 ms). Cerca de 100 ms. |
| `POST /v1/kyc/sessions` (meta 4 s) | Chamada à Didit (~1 a 2 s, teto de 8 s), transação (~30 ms). O teto de 8 s só aparece em falha, que responde `503`. |
| `KycReconciliationJob` (meta 60 s) | 50 sessões, uma consulta à Didit cada (~500 ms) e uma transação (~40 ms). Cerca de 30 s no pior caso sequencial. Se passar do tempo, o timeout cancela e a próxima execução continua. |

**Índices da migração `003_kyc.ts`** (decisão 10):

| Índice | Uso |
|---|---|
| `kyc_sessions(provider, provider_session_id)`, único | Achar a sessão pelo webhook |
| `kyc_sessions(account_id)`, único parcial onde `status IN ('ABERTA','SDK_CONCLUIDO','EM_ANALISE')` | Uma sessão ativa por conta |
| `kyc_sessions(status, sdk_finished_at)` e `kyc_sessions(status, created_at)` | Candidatas da consulta |
| `kyc_processed_events(received_at)` | Limpeza |
| `push_tokens(token)`, único | Passar o token para a conta nova |

## 13. Conformidade das extensões

| Regra | Situação |
|---|---|
| SECURITY-03, 05, 08, 11, 12, 13, 14, 15 | Conforme no design: corpo bruto só na rota que precisa, verificação em tempo constante sem saída antecipada, `DIDIT_BASE_URL` restrito, credenciais fora do app e dos logs, limites de taxa, transições auditadas, alarmes de abuso e falha fechada. |
| SECURITY-06 | Roles de banco e permissões de leitura dos segredos ficam na U1b (`kyc_app` sem `UPDATE` e `DELETE` no histórico). |
| RESILIENCY-05, 07 | Conforme. Métricas, alarmes e alarmes de rotina parada. |
| RESILIENCY-10 | Conforme. Timeouts, repetições e breakers com classes de falha, comportamento degradado definido. |
| RESILIENCY-13 | Conforme. Runbooks novos em `operations-addendum.md`. |
| RESILIENCY-14 | Cenários RT-12 a RT-16 documentados, executados em Operations. |
| PBT-02, 04, 05, 06 | Verificação do webhook (ida e volta e sensibilidade), idempotência da decisão, mapa do mock, soma de meses e máquina de estados são candidatos a testes de propriedades na Code Generation. |
