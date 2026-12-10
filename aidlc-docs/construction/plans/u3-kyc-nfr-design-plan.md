# NFR Design Plan: U3 KYC e notificação

**Base:** os requisitos aprovados (`aidlc-docs/construction/u3-kyc/nfr-requirements/`), o Functional Design da U3 e os padrões da U1 e da U2 (outbox, travas de rotina, `cockatiel`, limitador de taxa em PostgreSQL, IP do cliente, alarmes por SNS e runbooks), que continuam valendo.

**O que este estágio decide:** como os requisitos viram padrões e componentes: a leitura do corpo bruto do webhook, a coordenação entre webhook e rotinas, os alarmes, as métricas de negócio e os runbooks.

**Já definido nos requisitos e no Functional Design (não vira pergunta):** webhook síncrono em transação, timeouts, repetições e breakers (U3-NFR-CON-01 a 04), limites de taxa, advisory lock das rotinas 2004 e 2005, retenção, ausência de dependências novas no backend e testes.

## Perguntas

## Question 1
Como a rota do webhook lê os **bytes brutos** do corpo? Hoje o `express.json` roda antes de todas as rotas e entrega só o objeto já lido. A assinatura `X-Signature` (alternativa à V2) é calculada sobre os bytes exatos, e a V2 sobre o JSON canônico do objeto.

A) **Parser específico da rota.** O app aceita uma lista de rotas "brutas" (`rawBodyRoutes`), e o `express.raw` com limite de 1 MB é montado nessas rotas **antes** do `express.json` global. Só o webhook usa. O verificador recebe os bytes, faz o `JSON.parse` depois da assinatura conferida e valida o schema. Nenhuma outra rota guarda o corpo bruto.

B) **Captura geral.** O `express.json` ganha a opção `verify` e guarda os bytes de toda requisição em `req.rawBody`. Mais simples de montar, mas todas as rotas, inclusive as de senha, mantêm uma cópia do corpo em memória e o limite de 100 KB continuaria valendo para o webhook.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Limita o corpo bruto à rota que precisa, permite o limite de 1 MB só nela e evita guardar senhas em mais um lugar.

[Answer]: A (resposta no chat: "Siga com as recomendações")

## Question 2
Quais são os limites e as severidades dos alarmes novos da U3 (SECURITY-14, RESILIENCY-05)? Todos vão ao tópico SNS da U1, por e-mail. Os limites são iniciais e ajustáveis.

A) Adoto a tabela abaixo:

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

B) Os mesmos, mas só SEV3 (e-mail sem acionamento) até a produção

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O webhook rejeitado e a transição proibida podem indicar fraude ou configuração errada, e a credencial recusada derruba o início de toda validação.

[Answer]: A (resposta no chat: "Siga com as recomendações")

## Question 3
O desenho emite métricas de **negócio** do KYC, além das operacionais? O `vision.md` tem um critério de "tempo de cadastro" ainda sem medida definida.

A) Sim. O backend emite, no formato EMF da U1:
- `KycSessionStarted`, `KycSdkCompleted` e `KycDecision{Decision, Origin}` (funil e distribuição do resultado)
- `KycTimeToDecisionSeconds`, da conclusão do SDK até a decisão final, sem rótulo por conta
- `KycRetryRequested`

O dashboard do CloudWatch ganha uma seção "KYC" com o funil, a distribuição de decisões e o tempo até a decisão. Nenhuma métrica leva conta, CPF ou token.

B) Só as métricas operacionais (breaker, rejeições, falhas de push e atrasos). Sem funil nem tempo de decisão.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Custa poucas linhas, não leva dado pessoal e dá o número que o critério de sucesso do `vision.md` pede.

[Answer]: A (resposta no chat: "Siga com as recomendações")

## Question 4
Onde fica o contador do limite de 120 por minuto de `GET /v1/accounts/me`? É a rota mais chamada (polling a cada 5 segundos), e cada requisição conta.

A) No PostgreSQL, com o mesmo limitador das outras rotas (`rate_limit_counters`, incremento atômico). É exato entre as tasks, ao custo de uma gravação por requisição. Com 50 pessoas esperando são cerca de 10 gravações por segundo e uma linha por conta por minuto, que a limpeza apaga.

B) Em memória, por task. Sem gravação extra, mas o limite efetivo vira 120 por task (até 480 com 4 tasks) e reinicia a cada deploy.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Uma só forma de limitar, exata e já testada, e a carga extra cabe com folga no volume assumido (U3-NFR-DES-06).

[Answer]: A (resposta no chat: "Siga com as recomendações")

## Question 5
Como o sistema trata os erros de **credencial ou crédito** da Didit (`401`, `403`, e `402` ou equivalente de saldo esgotado), diferentes de uma queda do serviço?

A) Como uma classe própria de falha: o início de sessão responde `503 PROVIDER_UNAVAILABLE` (a pessoa não vê o motivo), a métrica `KycProviderAuthFailed` dispara o alarme da pergunta 2, e esses erros **não** contam para o circuit breaker (repetir não ajuda e o breaker abriria sem motivo). A consulta periódica pula a execução e registra o motivo. Um runbook explica como trocar a chave.

B) Como qualquer falha da Didit: contam para o breaker e usam o alarme de breaker aberto

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Uma chave vencida ou revogada é erro de operação e precisa de ação humana rápida. Misturá-la com indisponibilidade atrasa o diagnóstico.

[Answer]: A (resposta no chat: "Siga com as recomendações")

## Decisões que tomei sem perguntar

Se discordar de alguma, avise antes de aprovar o design.

1. **Coordenação entre webhook e rotinas:** a mudança de status é uma transação curta com `SELECT ... FOR UPDATE` na linha da conta (R-STS-04), no nível de isolamento padrão (`READ COMMITTED`). A `KycReconciliationJob` processa **uma sessão por transação** e seleciona candidatas com `FOR UPDATE SKIP LOCKED`, para não esperar uma sessão que o webhook está tratando. A ordem de bloqueio é sempre conta e depois sessão, o que evita impasse.
2. **Idempotência:** o `INSERT` do `event_id` em `kyc_processed_events` fica na mesma transação da decisão. Uma violação de unicidade é tratada como evento repetido (`200`), e uma falha da transação desfaz tudo, inclusive o `event_id`.
3. **Circuit breaker por processo:** cada task da API e do worker tem o próprio breaker da Didit, igual ao da Pwned Passwords (U2). Com 2 a 4 tasks, isso é aceitável.
4. **Retry-After e cota da Didit:** `429` da Didit na criação de sessão vira `503 PROVIDER_UNAVAILABLE` com `retryAt` quando a Didit informar o `Retry-After`. Na consulta periódica, o `429` conta como falha de uma sessão e a rotina segue com as demais.
5. **Logs do webhook:** rejeições são registradas com no máximo 1 linha por motivo a cada 10 segundos por origem (o restante só soma na métrica `WebhookRejected`), para um ataque não encher o log. Nenhuma linha leva corpo, assinatura ou segredo.
6. **URL da Didit:** `DIDIT_BASE_URL` só aceita `https` e, fora de `local` e `workshop`, só o domínio `verification.didit.me`. Isso impede que um valor errado envie a API key para outro destino.
7. **Relógio:** o servidor usa o relógio injetável da U2. O app mostra `retryAvailableAt` do servidor, nunca calcula o prazo com o relógio do aparelho.
8. **App com falha de rede na espera:** o polling continua com recuo (5 s, 10 s e 20 s, teto de 30 s) até acabarem os 3 minutos, e mostra a mensagem de rede sem esconder a tela.
9. **Push em lote:** um envio por evento (sem lotes). O volume não justifica o agrupamento.
10. **Índices novos (migração 003):** `kyc_sessions(provider, provider_session_id)` único, `kyc_sessions(account_id)` único parcial para sessões ativas, `kyc_sessions(status, sdk_finished_at)` e `kyc_sessions(status, created_at)` para as consultas das rotinas, `kyc_processed_events(received_at)` para a limpeza, `push_tokens(token)` único e `account_status_history(account_id, occurred_at)` (já existe).
11. **Rotinas novas (worker):** `KycReconciliationJob` (trava 2004, intervalo da configuração, timeout de 2 min), `MockReviewResolverJob` (trava 2005, só registrada com o mock ativo, timeout de 1 min) e `KycEventCleanupJob` (trava 2006, a cada hora, lotes de 500, apaga eventos com mais de 90 dias).
12. **Operação:** runbooks novos RB-13 a RB-18 (webhooks rejeitados, transição proibida, resultado atrasado, Didit indisponível, credencial recusada, troca das credenciais) e cenários de resiliência RT-12 a RT-16 (Didit fora, credencial inválida, Expo fora, webhook repetido e atrasado, worker encerrado no meio da consulta), executados em Operations.

## Passos do plano

- [x] Step 1: analisar os requisitos aprovados e os padrões herdados
- [x] Step 2: gerar as perguntas e as decisões assumidas
- [x] Step 3: coletar as respostas e resolver ambiguidades
- [x] Step 4: gerar `nfr-design-patterns.md` (corpo bruto, verificação do webhook, coordenação, resiliência, alarmes, métricas e desempenho)
- [x] Step 5: gerar `logical-components.md` (componentes novos e os diagramas de fluxo)
- [x] Step 6: gerar `operations-addendum.md` (runbooks e cenários de resiliência)
- [x] Step 7: apresentar a mensagem de conclusão e aguardar a aprovação
