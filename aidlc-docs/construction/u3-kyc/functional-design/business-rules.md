# Regras de negócio: U3 KYC e notificação

Cada regra tem um identificador, usado pelos testes e pelos passos do Code Generation. As referências `Q` são às perguntas de `u3-kyc-functional-design-plan.md`, e `E` às do arquivo de esclarecimentos.

---

## R-STS: máquina de estados da conta (Q5 A, KYC-03, KYC-06, KYC-07)

| De | Para | Quem pode causar | Origem no histórico |
|---|---|---|---|
| `AGUARDANDO_VALIDACAO` | `EM_ANALISE`, `APROVADA` ou `NEGADA` | Decisão da Didit ou do mock | `webhook`, `consulta_periodica` ou `mock` |
| `EM_ANALISE` | `APROVADA` ou `NEGADA` | Decisão final da Didit ou do mock | `webhook`, `consulta_periodica` ou `mock` |
| `NEGADA` | `AGUARDANDO_VALIDACAO` | **Só** a nova tentativa (R-RTY) | `nova_tentativa` |
| `APROVADA` | nenhum | | |

- **R-STS-01:** qualquer outra transição é recusada com o resultado `INVALID_TRANSITION`. O evento fica registrado em `kyc_processed_events`, sai a métrica `InvalidTransition` (alarme) e nenhum status muda.
- **R-STS-02:** o mesmo status pedido de novo (por exemplo, `EM_ANALISE` para `EM_ANALISE`) não é transição. Devolve `NO_CHANGE`, sem histórico e sem evento no outbox. É isso que faz o webhook e a consulta periódica, chegando juntos com o mesmo resultado, gerarem uma única transição (KYC-04).
- **R-STS-03:** `APROVADA` é final. Uma correção de decisão feita na Console da Didit depois da decisão não muda a conta (resultado `INVALID_TRANSITION` e alarme). Mudar uma decisão aprovada exige um processo próprio, fora do escopo.
- **R-STS-04:** toda mudança de status acontece numa transação com três gravações: o novo status em `accounts`, a linha de `account_status_history` e o evento `AccountStatusChanged` no outbox (R5.1 da U1). O registro da conta é lido com `SELECT ... FOR UPDATE`, para que o webhook e a consulta periódica simultâneos não corram juntos.
- **R-STS-05:** a decisão da Didit nunca vem do app. O aviso de conclusão do SDK não muda o status (KYC-02).

## R-SES: sessões de KYC (Q7 A, KYC-01)

- **R-SES-01:** cada conta tem no máximo uma sessão ativa (`ABERTA`, `SDK_CONCLUIDO` ou `EM_ANALISE`). Criar outra sessão marca a anterior como `SUBSTITUIDA`, na mesma transação, com o registro da conta bloqueado.
- **R-SES-02:** só uma conta `AGUARDANDO_VALIDACAO` cria sessão. Qualquer outro status devolve `409 KYC_NOT_ALLOWED`, sem chamar a Didit (conta `APROVADA` incluída).
- **R-SES-03:** a conta e o `vendor_data` vêm do token. O corpo pode trazer `accountId` só para a conferência: se for diferente do token, a resposta é `403 FORBIDDEN`, sem efeito (KYC-01). Nenhuma rota recebe a conta pela URL.
- **R-SES-04:** a sessão na Didit é criada com `workflow_id = DIDIT_WORKFLOW_ID` e `vendor_data = accountId`. O `session_token` volta ao app. A API key, o `session_id` e a URL da sessão não voltam.
- **R-SES-05:** se a Didit não responde no prazo (8 s) ou o circuit breaker está aberto, a resposta é `503 PROVIDER_UNAVAILABLE`, nenhuma sessão local é criada e a conta continua como estava. A criação da sessão não é repetida automaticamente, porque não é idempotente; a pessoa toca de novo.
- **R-SES-06:** se a gravação local falhar depois de a Didit criar a sessão, a sessão da Didit fica órfã (expira sozinha, sem custo, porque só se paga por verificação concluída). A resposta é `500`, e há log com o `session_id` mascarado.
- **R-SES-07 (aviso de conclusão):** `POST /v1/kyc/sessions/current/sdk-completions` marca `sdk_finished_at` e `status = SDK_CONCLUIDO` na sessão ativa.
  - Repetir o aviso devolve `204` sem mudar nada.
  - Se a conta já saiu de `AGUARDANDO_VALIDACAO` (o webhook chegou antes do aviso), devolve `204` sem mudar nada: não é erro.
  - Sem sessão ativa e com a conta `AGUARDANDO_VALIDACAO`: `409 NO_ACTIVE_SESSION`.
  - Se o corpo trouxer o resultado que o SDK devolveu (`sdkResult`), ele é só registrado em log e na métrica. Nunca muda status.
- **R-SES-08:** o cancelamento do SDK pela pessoa não chama o backend. A sessão fica `ABERTA` e é substituída quando a pessoa inicia de novo (ou consultada depois de 15 minutos, R-REC-02).

## R-WHK: webhook da Didit (KYC-03, Q1 A, Q2 A)

`POST /v1/webhooks/didit` é público, mas autenticado pelo HMAC. Ordem das verificações, a primeira que falha encerra:

1. **R-WHK-01 (limite de taxa):** 600 por minuto por origem. Acima disso, `429`. A origem é a do `CloudFront-Viewer-Address` ou do socket (U2).
2. **R-WHK-02 (corpo):** o corpo bruto é guardado como bytes e limitado a 1 MB nesta rota. Acima disso, `413`. As outras rotas continuam em 100 KB.
3. **R-WHK-03 (tempo):** `X-Timestamp` ausente, inválido ou a mais de 300 segundos do relógio do servidor (para os dois lados): `401`, sem mudar nada.
4. **R-WHK-04 (assinatura):** o servidor calcula o HMAC-SHA256 com `DIDIT_WEBHOOK_SECRET`:
   - sobre o **JSON canônico** do corpo (chaves em ordem, em todos os níveis, sem espaços, Unicode preservado), para comparar com `X-Signature-V2`
   - sobre os **bytes brutos**, para comparar com `X-Signature`
   - a conferência aceita o cabeçalho ou o `-Previous` correspondente (durante a troca do segredo)
   - a comparação é em **tempo constante** (`timingSafeEqual`), com o tamanho conferido antes
   - qualquer falha: `401`, métrica `WebhookRejected` (alarme) e log sem corpo e sem assinatura
   - nunca se aceita um webhook só com `X-Signature-Simple` (autentica o envelope, mas não a decisão)
5. **R-WHK-05 (leitura):** o corpo é validado por schema (`WebhookEnvelope`). Inválido: `400`.
6. **R-WHK-06 (tipo e status):** `webhook_type` diferente de `status.updated` devolve `200` e é ignorado. O status é traduzido assim (texto exato, com maiúsculas):

   | Status da Didit | Resultado |
   |---|---|
   | `Approved` | decisão `APPROVED` |
   | `Declined` | decisão `DECLINED` |
   | `In Review` | decisão `IN_REVIEW` |
   | `Abandoned`, `Expired` | sessão encerrada, a conta não muda (R-SES-09) |
   | `Not Started`, `In Progress` | pendente, sem efeito |
   | `Resubmitted`, `Kyc Expired`, `Awaiting User` e qualquer valor desconhecido | ignorado, com log do `session_id` mascarado e do status |

7. **R-WHK-07 (sessão):** a sessão local é buscada por `provider_session_id`.
   - Não existe: resultado `SESSION_UNKNOWN`, `200`.
   - Existe, mas o `vendor_data` do evento não é o `account_id` da sessão: resultado `VENDOR_MISMATCH`, nenhum status muda, métrica `WebhookRejected` e `200` (repetir não ajuda).
   - Está `SUBSTITUIDA`: resultado `SESSION_SUPERSEDED`, `200`.
8. **R-WHK-08 (idempotência):** o `event_id` entra em `kyc_processed_events`. Se já existia, `200` sem processar de novo. Falha interna (banco fora) devolve `500`, para a Didit repetir, e o `event_id` não fica gravado porque a gravação faz parte da mesma transação.
9. **R-WHK-09 (efeito):** aplica a decisão pela regra R-DEC.
- **R-WHK-10:** as respostas são genéricas, sem detalhe do motivo (SECURITY-09). Um `200` não confirma que o status mudou.

**R-SES-09 (sessão encerrada):** `Abandoned` e `Expired` marcam a sessão `ENCERRADA` e `resolved_at`. A conta continua `AGUARDANDO_VALIDACAO`, o contador de tentativas não muda e o app mostra de novo a tela de início (`START_KYC`). Há log e o resultado `SESSION_ENDED`. Se a sessão já estava `RESOLVIDA` ou `SUBSTITUIDA`, nada muda.

## R-DEC: aplicação da decisão (comum ao webhook, à consulta e ao mock)

- **R-DEC-01:** a decisão chega com origem (`webhook`, `consulta_periodica` ou `mock`) e um `event_id`.
- **R-DEC-02 (mock):** se `ADAPTER_KYC=mock` **ou** `FLAG_KYC_MOCK=true`, a decisão `APPROVED`, `DECLINED` ou `IN_REVIEW` recebida é **substituída** pela decisão do CPF da conta (R-MCK-01), e a origem passa a ser `mock`. `Abandoned` e `Expired` não são substituídos.
- **R-DEC-03:** a transição segue a R-STS. Em caso de sucesso:
  - `IN_REVIEW`: a sessão fica `EM_ANALISE` com `in_review_at`
  - `APPROVED` ou `DECLINED`: a sessão fica `RESOLVIDA` com `resolved_at`
- **R-DEC-04:** só o status final e as datas são guardados (R-DAT-01).
- **R-DEC-05 (decisão final que chega para sessão `RESOLVIDA` de outra decisão):** é `INVALID_TRANSITION` (R-STS-03).

## R-REC: consulta periódica à Didit (KYC-04, Q8 A, Q9 A)

A `KycReconciliationJob` (chave de trava 2004) roda no worker, com o intervalo de `KYC_POLL_INTERVAL_SECONDS`.

- **R-REC-01 (candidatas):** sessões `SDK_CONCLUIDO` com `sdk_finished_at` mais antigo que `KYC_POLL_MIN_AGE_SECONDS` (10 minutos em produção e 30 segundos no ambiente de testes), e sem `poll_stopped_at`.
- **R-REC-02 (sem aviso de conclusão):** sessões `ABERTA` com `created_at` mais antigo que `KYC_POLL_UNFINISHED_AFTER_SECONDS` (15 minutos). Cobre o app que fechou antes de avisar o backend.
- **R-REC-03:** sessões `EM_ANALISE`, para o caso de o webhook da decisão final se perder.
- **R-REC-04 (como):** até 50 sessões por execução, da mais antiga para a mais nova. Para cada uma, consulta `GET /v3/session/{id}/decision/` (timeout de 8 s, até 2 repetições com recuo e circuit breaker) e aplica o resultado pela R-DEC, com origem `consulta_periodica` e `event_id = poll:{session_id}:{status}`.
  - `PENDING`: só atualiza `last_polled_at`.
  - Falha ou timeout: a conta fica como estava, e a próxima execução tenta de novo.
  - Webhook e consulta com o mesmo resultado geram uma única transição (R-STS-02).
- **R-REC-05 (desistir):** a sessão `SDK_CONCLUIDO` ou `ABERTA` sem resultado depois de `KYC_POLL_GIVE_UP_HOURS` (24 h), contadas do aviso de conclusão (ou da criação, sem aviso), recebe `poll_stopped_at`. A rotina para de consultá-la, sai a métrica `KycResultOverdue` (alarme) e o log registra o `session_id`. A conta continua `AGUARDANDO_VALIDACAO`.
  - O `GET /v1/accounts/me` passa a devolver `resultDelayed: true`.
  - O app mostra "A validação está demorando" e o botão "Validar de novo", que cria uma nova sessão (R-SES-01) **sem gastar** uma das 3 novas tentativas.
- **R-REC-06:** a sessão `EM_ANALISE` é consultada por até `KYC_REVIEW_POLL_LIMIT_HOURS` (7 dias) a partir de `in_review_at`. Depois disso, `poll_stopped_at` e a mesma métrica `KycResultOverdue`. A conta continua `EM_ANALISE`.
- **R-REC-07:** a rotina usa o advisory lock da U1 (uma execução por vez entre as tasks) e respeita o timeout e o cancelamento por sinal.

## R-MCK: mock de KYC (FR-09, Q3 A, Q4 A)

- **R-MCK-01 (tabela do CPF):** pelo último dígito do CPF da conta:

  | Último dígito | Decisão |
  |---|---|
  | 0 a 4 | `APPROVED` |
  | 5 a 7 | `DECLINED` |
  | 8 | `IN_REVIEW`, e depois `APPROVED` |
  | 9 | `IN_REVIEW`, e depois `DECLINED` |

  Todo dígito de 0 a 9 leva a exatamente um resultado, e o mesmo CPF sempre dá o mesmo resultado, em qualquer tentativa (FR-09).
- **R-MCK-02 (dois níveis):**
  - `FLAG_KYC_MOCK=true` com `ADAPTER_KYC=real`: a Didit real roda, e a decisão que ela devolve é trocada (R-DEC-02).
  - `ADAPTER_KYC=mock`: o `MockKycProvider` cria sessões falsas (`mock-{uuid}` e `provider: "mock"`), sem rede e sem credenciais. A decisão sai pela `KycReconciliationJob`, como se o webhook tivesse se perdido: o mock devolve uma decisão qualquer só depois que a sessão tem o aviso de conclusão (`sdk_finished_at`), e a R-DEC-02 a troca pela do CPF.
- **R-MCK-03 (revisão):** a conta de CPF 8 ou 9 fica 1 minuto (`KYC_MOCK_REVIEW_DELAY_SECONDS`) em `EM_ANALISE`. A `MockReviewResolverJob` (trava 2005, a cada `KYC_MOCK_RESOLVER_INTERVAL_SECONDS`) procura contas `EM_ANALISE` cuja última transição para esse status tem origem `mock` e é mais antiga que o atraso, e aplica `APPROVED` (8) ou `DECLINED` (9), com origem `mock` e `event_id = mock:{session_id}:{decisão}`. Ela só age com o mock ligado.
- **R-MCK-04 (trava):** o mock nunca roda em produção. `ADAPTER_KYC=mock` e `FLAG_KYC_MOCK=true` entram na trava de mocks da U1 (`APP_ENV` desconhecido ou de produção recusa a inicialização, KYC-03). Os mocks ativos aparecem no log de inicialização.
- **R-MCK-05:** o app não muda por causa do mock, exceto em `provider: "mock"`, em que ele não abre o SDK nativo (R-APP-02).
- **R-MCK-06 (testes):** os testes usam o gerador de CPF válido com o último dígito escolhido, de `packages/shared/src/testing.ts`.

## R-RTY: nova tentativa (KYC-08, FR-16, Q6 A)

`POST /v1/accounts/me/kyc-retries` (JWT, 5 por hora por conta).

- **R-RTY-01:** só uma conta `NEGADA` pede nova tentativa. Outro status: `409 NOT_DECLINED`.
- **R-RTY-02 (prazo):** a nova tentativa só é aceita depois de **3 meses de calendário** (`KYC_RETRY_WAIT_MONTHS`) contados da transição mais recente para `NEGADA` no histórico. O cálculo soma os meses ao instante da negação, no fuso UTC, e, se o dia não existir no mês de destino, usa o último dia desse mês (31/01 mais 3 meses vira 30/04). Se `KYC_RETRY_WAIT_SECONDS` estiver preenchida (só `local` e `workshop`), vale essa quantidade de segundos. Antes do prazo: `422 RETRY_TOO_EARLY` com `retryAt`.
- **R-RTY-03 (limite):** `kyc_retry_count` nunca passa de 3. Com o contador em 3, o pedido devolve `422 RETRY_LIMIT_REACHED`, e a negação é definitiva (`DECLINED_FINAL`).
- **R-RTY-04 (efeito):** numa transação, com a conta bloqueada, confere as regras acima, soma 1 a `kyc_retry_count`, muda o status para `AGUARDANDO_VALIDACAO` com origem `nova_tentativa` e grava o histórico e o evento no outbox. Os dados e os aceites ficam como estão. O contador sobe no início da nova tentativa, mesmo que a pessoa não conclua.
- **R-RTY-05 (burlar pela API):** as regras são verificadas no backend a cada chamada. Chamar a API antes do prazo é recusado (KYC-08). O app só esconde o botão.
- **R-RTY-06:** a nova tentativa não cria sessão. A pessoa vai à tela de início e cria a sessão pela R-SES.
- **R-RTY-07 (mock):** o resultado com o mock é sempre o mesmo para o mesmo CPF (R-MCK-01).

## R-ACC: leitura da conta (`getMyAccount`, KYC-05)

- **R-ACC-01:** `GET /v1/accounts/me` usa só a conta do token. Não existe rota por identificador de conta.
- **R-ACC-02 (`nextStep`):** calculado assim, na ordem:
  1. `EM_ANALISE`: `IN_REVIEW`
  2. `APROVADA`: `HOME`
  3. `NEGADA`: com `kyc_retry_count >= KYC_MAX_RETRIES`, `DECLINED_FINAL`; senão, com o prazo vencido, `DECLINED_CAN_RETRY`; senão, `DECLINED_RETRY_LATER` com `retryAvailableAt`
  4. `AGUARDANDO_VALIDACAO` com sessão `SDK_CONCLUIDO`: `WAIT_RESULT`
  5. `AGUARDANDO_VALIDACAO` nos outros casos (sem sessão, sessão `ABERTA`, sessão encerrada ou substituída): `START_KYC` (a validação interrompida recomeça do início, FR-13)
- **R-ACC-03:** `resultDelayed` é `true` quando a sessão ativa tem `poll_stopped_at`. Nesse caso o `nextStep` continua `WAIT_RESULT`, e o app mostra a opção de validar de novo.
- **R-ACC-04:** quando o app abre autenticado, ele chama essa rota e navega pelo `nextStep` (a U4 faz o mesmo no login).
- **R-ACC-05:** o status vem sempre do backend. O app nunca decide o status pelo que o SDK devolveu (FR-07).

## R-NOT: notificações (NOT-01, NOT-02, Q12 B, Q13 A, Q14 B, E3 A)

- **R-PSH-01 (registro):** `PUT /v1/push-tokens/current` (JWT, 20 por hora por conta) com `{ token, platform }`. O token precisa ser do formato do Expo (`ExponentPushToken[...]` ou `ExpoPushToken[...]`, de 10 a 80 caracteres no interior) e a plataforma `ios` ou `android`. A conta vem do token de acesso. O corpo pode trazer `accountId` só para conferência (`403` se for diferente).
- **R-PSH-02 (um por conta):** cada conta tem um token. Registrar um novo substitui o anterior. Um token pertence a uma conta só: se outra conta registrar o mesmo token (aparelho compartilhado), ele sai da conta antiga e vai para a nova, na mesma transação.
- **R-PSH-03 (quando o app registra):** na tela de início do KYC, depois da permissão concedida; de novo em toda abertura autenticada com a permissão; e quando o sistema avisa que o token mudou. Negar a permissão não impede o cadastro: o app segue para o SDK sem insistir (NOT-01).
- **R-PSH-04 (logout):** `DELETE /v1/push-tokens/current` apaga o token da conta (`204`, mesmo sem token). A U4 chama essa rota no logout. Como há um token por conta, o logout num aparelho apaga o token da conta, inclusive se ela foi registrada por outro aparelho. Ao entrar de novo, o app registra o token do aparelho atual.
- **R-PSH-05 (quando envia):** o consumidor do evento `AccountStatusChanged` envia o push só quando `from = EM_ANALISE` e `to` é `APROVADA` ou `NEGADA` (Q13 A). Nas outras mudanças, o evento é consumido sem enviar nada.
- **R-PSH-06 (conteúdo):** título "Seu cadastro" e texto "Há uma atualização no seu cadastro". Sem nome, CPF nem resultado. O `data` leva só `{ "type": "ACCOUNT_STATUS" }`. Tocar no push abre o app, que busca o status (R-ACC-04).
- **R-PSH-07 (falhas):** a chamada ao Expo tem timeout de 5 s e circuit breaker.
  - Sem token registrado: nada é enviado e nada falha.
  - Resposta do ticket com `DeviceNotRegistered`: o token é apagado, e o evento é concluído.
  - Outra falha (rede, timeout, erro do Expo): o consumidor lança erro, e o outbox da U1 repete com recuo (até 10 tentativas). A falha nunca desfaz a mudança de status (NFR-RES-06) e fica registrada como métrica `PushFailed`.
  - Não há consulta de recibos do Expo.
  - Um push pode chegar duas vezes se a confirmação do Expo se perder. É aceito, porque o texto é o mesmo e não leva dado.
- **R-PSH-08 (mock):** com `ADAPTER_PUSH=mock`, o consumidor só registra em log que enviaria, sem rede.

## R-APP: regras do app (Q10 A, Q14 B, Q15 A)

- **R-APP-01 (NFC):** o SDK é configurado com NFC desligado, no plugin do `app.json` e no workflow da Didit. O iOS mínimo continua 16.4 e não há entitlement de NFC.
- **R-APP-02 (mock no app):** se a resposta de `POST /v1/kyc/sessions` trouxer `provider: "mock"`, o app não abre o SDK. Vai direto ao aviso de conclusão e à tela de espera.
- **R-APP-03 (espera):** a tela de espera consulta `GET /v1/accounts/me` a cada 5 segundos por até 3 minutos. Depois disso, mostra "Avisaremos você" (se o push estiver permitido) e só consulta quando o app volta ao primeiro plano, quando a pessoa toca no push e na abertura do app. Quando o `nextStep` muda, a navegação segue o novo valor.
- **R-APP-04 (câmera):** com a permissão negada, o app explica por que precisa da câmera e oferece abrir as configurações do aparelho (KYC-02).
- **R-APP-05 (erros do SDK):** falha do SDK mostra "Não foi possível abrir a validação. Tente de novo.", sem o detalhe técnico, e a sessão continua `ABERTA`.
- **R-APP-06 (push sem token):** simulador, falta do `projectId` do Expo ou falha ao obter o token do Expo não impede o fluxo. O app segue sem registrar o token.

## R-DAT: dados e LGPD (Q16 A)

- **R-DAT-01:** o backend guarda só o status final, o `session_id`, o `event_id` e as datas. O objeto `decision`, os avisos de recusa (`warnings`) e as imagens nunca são guardados nem logados.
- **R-DAT-02:** a tela de conta negada usa um texto fixo e orienta procurar o atendimento. Os motivos ficam na Console da Didit.
- **R-DAT-03:** logs nunca levam a API key, o segredo do webhook, o `session_token`, a assinatura, o corpo do webhook nem o token de push (mascarado). O logger da U1 redige esses campos, e o campo `provider_session_id` aparece mascarado.
- **R-DAT-04:** o fluxo internacional com a Didit e com o Expo segue o que `technical-validation.md` registra (NFR-SEC-14). O push não leva dado pessoal.

## R-CFG: configuração e inicialização

- **R-CFG-01:** com `ADAPTER_KYC=real`, a API **não inicia** sem `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET` (32 caracteres ou mais) e `DIDIT_WORKFLOW_ID` (falha fechada, SECURITY-15). O worker exige a `DIDIT_API_KEY` e o `DIDIT_WORKFLOW_ID`.
- **R-CFG-02:** as credenciais ficam só em `services/backend/.env` no ambiente local (ignorado pelo Git e pelo Docker). O `.env.example` traz só os nomes, vazios. Na AWS (U1b): a API key e o segredo do webhook no Secrets Manager e o `workflow_id` no SSM. Nada disso tem prefixo `EXPO_PUBLIC_` nem vai ao app.
- **R-CFG-03 (varredura de segredos):** a varredura no pipeline (Gitleaks) **não entra agora**. Fica registrada como pendência da U1b (esclarecimento 1 B).
- **R-CFG-04:** `KYC_RETRY_WAIT_SECONDS` preenchida fora de `local` e `workshop` recusa a inicialização.

## R-RL: limites de taxa

| Limite | Valor | Chave |
|---|---|---|
| Início de sessão de KYC | 5 por hora | conta |
| Aviso de conclusão do SDK | 20 por hora | conta |
| Registro de token de push | 20 por hora | conta |
| Pedido de nova tentativa | 5 por hora | conta |
| Webhook | 600 por minuto | origem |

Todos configuráveis (`business-logic-model.md`, configuração). Acima do limite: `429 RATE_LIMITED` com `retryAt`, e a métrica `RateLimited`.

---

## Erros da API da U3

| Código | Status HTTP | Quando |
|---|---|---|
| `KYC_NOT_ALLOWED` | 409 | Conta fora de `AGUARDANDO_VALIDACAO` pedindo sessão |
| `NO_ACTIVE_SESSION` | 409 | Aviso de conclusão sem sessão ativa |
| `NOT_DECLINED` | 409 | Nova tentativa de conta que não está `NEGADA` |
| `RETRY_TOO_EARLY` | 422 | Antes do prazo. Traz `retryAt`. |
| `RETRY_LIMIT_REACHED` | 422 | As 3 novas tentativas já foram usadas |
| `FORBIDDEN` | 403 | `accountId` do corpo diferente do token |
| `PROVIDER_UNAVAILABLE` | 503 | Didit sem resposta ou circuit breaker aberto |
| `RATE_LIMITED` | 429 | Limite de taxa |
| `VALIDATION_FAILED` | 400 | Corpo inválido (inclui token de push fora do formato) |
| `UNAUTHORIZED` | 401 | Token ausente ou inválido. No webhook, assinatura ou tempo inválidos. |

Todas as respostas seguem o formato de erro da U1 (RFC 9457 com `code`), sem detalhe interno.

## Candidatos a teste de propriedades (PBT)

- **Máquina de estados (PBT-06):** em qualquer sequência de eventos da Didit, do mock e de novas tentativas, só as transições da R-STS acontecem, e o histórico reproduz o status atual.
- **Idempotência (PBT-04):** processar o mesmo evento duas vezes dá o mesmo estado que processar uma vez. Webhook e consulta com o mesmo resultado geram uma transição.
- **Mapa do mock (PBT-05):** todo dígito de 0 a 9 leva a exatamente um resultado, igual à tabela.
- **Contador de tentativas (PBT-03):** `kyc_retry_count` nunca passa de 3, e nenhuma nova tentativa é aceita antes do prazo (fronteira de um instante).
- **Soma de meses (PBT-05):** a data de prazo nunca é anterior à negação, e fica no mesmo dia do mês ou no último dia do mês de destino.
- **Assinatura (PBT-02):** o JSON canônico independe da ordem das chaves, e assinar e verificar com o mesmo segredo sempre confere, enquanto qualquer alteração do corpo ou do timestamp falha.
- **`nextStep`:** é função total do estado (nenhuma combinação deixa de ter um valor).
