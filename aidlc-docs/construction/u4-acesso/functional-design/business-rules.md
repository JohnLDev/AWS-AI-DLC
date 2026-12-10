# Regras de negócio: U4 Acesso
Cada regra tem um identificador, usado pelos testes e pelos passos do Code Generation. As referências `Q` são às perguntas de `u4-acesso-functional-design-plan.md`, e `D` às decisões tomadas sem perguntar.
---
## R-LGN: login com CPF e senha (AUT-01, Q2 A, Q3 A, Q6 A)
`POST /v1/auth/sessions` é público (a rota documenta o motivo) e protegido por limite de taxa e por bloqueio por CPF.
- **R-LGN-01 (ordem das verificações; a primeira que falha encerra):**
  1. limite de taxa por IP (R-LIM) → `429 RATE_LIMITED`
  2. corpo com schema estrito: `cpf` (11 dígitos, dígitos verificadores válidos) e `password` (texto, 1 a 128 caracteres) → `400 VALIDATION_FAILED`
  3. reserva da tentativa e conferência do bloqueio (R-LCK) → `429 LOGIN_LOCKED`
  4. busca do `account_id` pelo CPF
  5. autenticação no provedor de identidade (Cognito ou mock)
  6. credencial recusada → `401 INVALID_CREDENTIALS`; aceita → `200` com os tokens
- **R-LGN-02:** a resposta de sucesso devolve só `accessToken`, `refreshToken` e `accessExpiresIn` (900). O destino da pessoa vem de `GET /v1/accounts/me` (`nextStep`), que o app consulta depois do login (Q6 A). Não há `nextStep` na resposta do login.
- **R-LGN-03 (conta e destino):** o login não depende do status da conta. `APROVADA` leva à tela inicial, `EM_ANALISE` e `NEGADA` às telas de status e `AGUARDANDO_VALIDACAO` à retomada (R-RET). Quem decide é o `nextStep` da U3.
- **R-LGN-04 (CPF sem conta, Q3 A):** a resposta é a mesma de uma senha errada (`401 INVALID_CREDENTIALS`, mesmo corpo e mesmos cabeçalhos). Para o tempo e o número de chamadas serem do mesmo tamanho, o backend autentica no provedor um nome de usuário inexistente, gerado a cada chamada, com a senha recebida (ajuste do NFR Design da U4: um usuário fictício fixo seria bloqueado pelo Cognito depois de 5 falhas e responderia diferente). Toda resposta `INVALID_CREDENTIALS` só sai depois de um piso de tempo (`LOGIN_FAILURE_MIN_MS`, 600 ms). No mock, o mesmo cálculo de scrypt roda contra um hash fictício. O bloqueio (R-LCK) vale igual para CPF com e sem conta.
- **R-LGN-05 (rascunho):** um CPF que só tem rascunho (conta ainda não criada) é tratado como CPF sem conta (D7).
- **R-LGN-06 (provedor fora do ar):** timeout ou circuit breaker aberto do provedor devolve `503 PROVIDER_UNAVAILABLE` e **não conta como tentativa errada**: a reserva da tentativa é devolvida (R-LCK-06).
- **R-LGN-07 (log):** o log do login registra o resultado (`LOGIN_OK`, `LOGIN_FAILED`, `LOGIN_LOCKED`), o `account_id` quando há sucesso e o nível de bloqueio. Nunca registra CPF, senha, tokens nem a chave do bloqueio (D1). O `redact` do pino já cobre `password`, `cpf` e tokens.
- **R-LGN-08 (aparelhos):** cada login gera um par de tokens independente. Vários aparelhos ao mesmo tempo são permitidos, e o logout de um não derruba o outro (D6).
## R-LCK: bloqueio progressivo por CPF (AUT-05, FR-14, Q1 A, Q2 A, D1 a D4)
- **R-LCK-01 (chave):** o estado do bloqueio fica em `login_lockouts`, com chave `cpf_key = HMAC-SHA256(RATE_LIMIT_PEPPER, "login-lockout:" + cpf)`. O CPF nunca é gravado nessa tabela. Vale para CPF com e sem conta.
- **R-LCK-02 (escada):** o nível de bloqueio vai de 1 a 9, com duração:

| Nível | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|
| Duração | 15 min | 30 min | 1 h | 2 h | 4 h | 8 h | 16 h | 24 h | 24 h |

  A duração nunca diminui com o nível e nunca passa de 24 h. Do nível 1 ao 8 a duração do nível seguinte é o dobro da anterior, até o teto. A função é `lockDuration(level)`, pura e testável.
- **R-LCK-03 (contagem):** a cada **3 erros seguidos** o nível sobe 1 (até 9) e o login do CPF fica bloqueado pela duração do novo nível. As falhas seguidas voltam a zero quando o bloqueio começa. Cada novo nível exige mais 3 erros.
- **R-LCK-04 (reserva antes do provedor, D2):** a tentativa é contada **antes** de ir ao provedor, na mesma operação atômica que confere o bloqueio (`SELECT ... FOR UPDATE` do registro, ou `INSERT ... ON CONFLICT DO UPDATE` com condição). Passos da reserva:
  1. Se não há registro, ele é criado com falhas = 0 e nível = 0.
  2. Se `locked_until > agora`, a tentativa é recusada com `LOGIN_LOCKED` e **não conta**, sem chamar o provedor.
  3. Se a última falha foi há mais de 24 h, falhas e nível voltam a zero (R-LCK-07).
  4. A falha seguida é somada (+1). Se chegou a 3, o nível sobe, `locked_until = agora + duração` e as falhas seguidas voltam a zero.
  5. A tentativa reservada segue ao provedor, inclusive a terceira (que acabou de provocar o bloqueio).
  Com isso, 10 tentativas paralelas nunca fazem mais de 3 chamadas ao provedor por janela, com 1 a 4 tasks.
- **R-LCK-05 (sucesso):** login correto zera falhas, nível e `locked_until` do CPF (a terceira tentativa que acertou desfaz o bloqueio que ela mesma provocou). O reset é a única forma de zerar o nível antes de 24 h sem erros.
- **R-LCK-06 (devolução):** quando o provedor responde com indisponibilidade (não com credencial recusada), a reserva é desfeita: a falha somada é devolvida e, se aquela reserva tinha provocado o bloqueio, ele é desfeito. A pessoa não é bloqueada por falha do provedor.
- **R-LCK-07 (decaimento, Q1 A):** passadas 24 h desde a última falha (`last_failure_at`) sem nenhum erro novo, o nível e as falhas voltam a zero no próximo uso. A rotina `LoginLockoutCleanupJob` apaga os registros sem bloqueio vigente e com a última falha há mais de 24 h.
- **R-LCK-08 (durante o bloqueio):** a resposta é `429` com `code: LOGIN_LOCKED` e `retryAt` (ISO 8601, UTC), igual para CPF com e sem conta. Não revela se o CPF existe. A tentativa recusada não chega ao provedor e não é contada.
- **R-LCK-09 (sessão aberta):** o bloqueio vale só para o login com senha. A renovação do refresh token e o uso do access token não consultam o bloqueio (FR-12, AUT-05, D4).
- **R-LCK-10 (alarme):** cada bloqueio aplicado emite a métrica `LoginLocked`; cada erro de credencial emite `LoginFailed`; o limiar do alarme é definido no NFR Design (SECURITY-14).
## R-LIM: limites de taxa (Q4 A)
| Chave | Limite | Janela |
|---|---|---|
| `login:ip` | 20 | 1 minuto, por IP do cliente |
| `login-cpf-distinct:ip` | 100 CPFs distintos | 1 hora, por IP |
| `refresh:ip` | 60 | 1 minuto, por IP |
- **R-LIM-01:** o estouro devolve `429 RATE_LIMITED` com `retryAt`. Os valores vêm de `RATE_LIMIT_LOGIN_PER_IP_MINUTE`, `RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR` e `RATE_LIMIT_REFRESH_PER_IP_MINUTE`.
- **R-LIM-02:** o limite por IP vale antes do bloqueio por CPF. O IP vem do `res.locals.clientIp` da U2 (IPv6 em /64, falha fechada).
## R-SSN: renovação da sessão (AUT-02, Q5 A)
`POST /v1/auth/sessions/refresh` é público, autenticado pelo próprio refresh token.
- **R-SSN-01:** corpo estrito `{ refreshToken }` (texto de 20 a 4096 caracteres). Token ausente, malformado, vencido, revogado ou desconhecido devolve `401 INVALID_REFRESH_TOKEN`, sempre com o mesmo corpo.
- **R-SSN-02 (rotação):** cada renovação devolve um **novo** par de tokens e invalida o refresh token usado. O access token dura 15 minutos e o refresh token 7 dias, contados do login (a rotação não estende a validade total de 7 dias do login).
- **R-SSN-03 (reuso, Q5 A):** se um refresh token **já substituído** é apresentado de novo, a renovação é recusada (`401 INVALID_REFRESH_TOKEN`) e **todos os refresh tokens daquela sessão de login são revogados**. Quem tem o token mais novo também precisa entrar de novo. O evento sai como `REFRESH_REUSE_DETECTED` no log (sem token) e na métrica `RefreshReuseDetected` (alarme).
- **R-SSN-04:** o access token já emitido continua válido até expirar (até 15 min). Revogar o refresh token não derruba o access token, porque o JWT é validado só por assinatura e validade (decisão herdada da U2).
- **R-SSN-05:** a renovação não consulta o bloqueio por CPF (R-LCK-09) nem o status da conta.
- **R-SSN-06:** `INVALID_REFRESH_TOKEN` não conta tentativa errada de login. O limite é só o `refresh:ip`.
## R-OUT: logout (AUT-03, Q7 A, D9)
`DELETE /v1/auth/sessions/current` exige JWT. Corpo estrito `{ refreshToken }`.
- **R-OUT-01:** o servidor revoga o refresh token informado (e a família dele, se houver). Responde `204`, sempre, mesmo que o token já esteja revogado, seja desconhecido ou pertença a outra conta. Nesse último caso nada é revogado, e o servidor não revela nada. A conta vem do JWT (nunca do corpo).
- **R-OUT-02 (ordem no app, Q7 A):** o app executa, nesta ordem e sem bloquear a saída por falha de nenhum passo:
  1. `DELETE /v1/push-tokens/current` (o aparelho deixa de receber push da conta, R-PSH-04 da U3)
  2. `DELETE /v1/auth/sessions/current` (revoga o refresh token)
  3. apaga os tokens do armazenamento seguro, o cache da conta e a senha em memória
  4. vai para a tela de login
  Cada chamada tem uma só tentativa e tempo de espera curto (5 s). Falha de rede ou de servidor não aparece para a pessoa. O app registra só um log local sem dado pessoal.
- **R-OUT-03:** depois do logout, o refresh token antigo é recusado (`401 INVALID_REFRESH_TOKEN`). O access token antigo ainda vale até 15 min (R-SSN-04).
- **R-OUT-04:** o logout de um aparelho não afeta os outros aparelhos da mesma conta (R-LGN-08).
## R-HOM: tela inicial (AUT-06, Q8 A)
`GET /v1/home` exige JWT.
- **R-HOM-01:** conta `APROVADA` recebe `200 { firstName }`, a primeira palavra do nome completo, sem espaços nas pontas. Nome vazio ou sem palavra devolve `firstName: null`, e o app mostra só "Bem-vinda".
- **R-HOM-02:** conta com outro status recebe `403 ACCOUNT_NOT_APPROVED`, sem corpo de dados. O app refaz `GET /v1/accounts/me` e vai para a tela do status (AUT-06, cenário negativo).
- **R-HOM-03:** a resposta não leva CPF, e-mail, renda, endereço, celular nem dado bancário (não há saldo nem extrato no escopo).
- **R-HOM-04:** a conta vem do token. Nenhuma rota recebe a conta pela URL ou pelo corpo.
## R-RET: retomada do cadastro (AUT-04, D8)
- **R-RET-01:** não há rota nova. Quem entra com a conta `AGUARDANDO_VALIDACAO` recebe `nextStep = START_KYC` (ou `WAIT_RESULT`, se o SDK já foi concluído) e vai à tela de validação.
- **R-RET-02:** se a pessoa saiu no meio do SDK, a sessão antiga continua `ABERTA`. Ao iniciar de novo, a U3 a marca `SUBSTITUIDA` e cria uma sessão nova na Didit (R-SES-01).
- **R-RET-03:** dados, endereço, celular confirmado e aceites já estão gravados na conta e nada é pedido de novo. O rascunho não participa (a conta já existe).
## R-APP: regras do app
- **R-APP-01:** o CPF é validado no app (máscara e dígitos verificadores) antes do envio. O botão "Entrar" fica desabilitado enquanto o CPF é inválido, a senha está vazia ou há requisição em andamento.
- **R-APP-02 (Q10 A):** o CPF digitado no login não é gravado no aparelho. A única exceção é o botão "Entrar" da tela de CPF já cadastrado da U2: o CPF já digitado passa para a tela de login só em memória (contexto React), é usado uma vez e apagado ao sair da tela. A senha nunca é preenchida.
- **R-APP-03:** durante o bloqueio, a tela mostra a hora a partir da qual a pessoa pode tentar de novo (no fuso do aparelho, com a data se não for hoje) e desabilita o botão até lá. O texto não menciona CPF, conta nem quantidade de tentativas restantes.
- **R-APP-04:** depois do login, o app guarda a sessão e vai para `/`, cuja rota inicial consulta `GET /v1/accounts/me` e navega pelo `nextStep` (U3).
- **R-APP-05 (sessão vencida):** quando a renovação falha (refresh token vencido, revogado ou reusado), o cliente da U1 apaga a sessão e o app mostra o login com a mensagem "Sua sessão expirou. Entre novamente."
- **R-APP-06 (Q11 A):** não há "Esqueci a senha" na tela de login.
- **R-APP-07 (Q9 A):** o botão "Sair" aparece nas telas de início do KYC, espera, em análise, negada e tela inicial.
- **R-APP-08:** os erros usam as mensagens pt-br por `code` (`INVALID_CREDENTIALS`, `LOGIN_LOCKED`, `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `NETWORK_ERROR`, `TIMEOUT`). O `detail` do backend nunca é exibido.
## Mapa das histórias
| História | Regras |
|---|---|
| AUT-01 | R-LGN-01 a 08, R-LIM, R-HOM-02, R-APP-01, R-APP-04, R-APP-08 |
| AUT-02 | R-SSN-01 a 06, R-APP-05 |
| AUT-03 | R-OUT-01 a 04 |
| AUT-04 | R-RET-01 a 03, R-LGN-03 |
| AUT-05 | R-LCK-01 a 10, R-LGN-04, R-APP-03 |
| AUT-06 | R-HOM-01 a 04, R-APP-04 |
