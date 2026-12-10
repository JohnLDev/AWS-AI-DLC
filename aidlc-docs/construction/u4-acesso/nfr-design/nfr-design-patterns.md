# Padrões de NFR: U4 Acesso
Decisões do `u4-acesso-nfr-design-plan.md`: o usuário aceitou as 5 recomendações (todas as respostas A) e as 11 decisões assumidas. Os padrões da U1, da U2 e da U3 continuam valendo. As regras `R-xxx` estão em `functional-design/business-rules.md` e os requisitos `U4-NFR-xxx` em `nfr-requirements/nfr-requirements.md`.
**Ajuste ao Functional Design (pergunta 2, A):** a R-LGN-04 previa um "usuário fictício fixo" para CPF sem conta. Passa a valer **um nome de usuário inexistente, gerado a cada chamada**, mais o piso de tempo da seção 3. O requisito de fundo (autenticar algo que não existe, para não distinguir CPF com e sem conta) não muda. O Cognito bloqueia por conta própria um usuário depois de 5 senhas erradas, e um usuário fictício fixo ficaria bloqueado e responderia diferente.
## 1. Reserva atômica da tentativa (U4-NFR-SEG-02, R-LCK-04, decisões 1 e 2)
Duas transações curtas, nunca com o Cognito no meio:
```
T1 (reserva)                                         ~ p95 < 50 ms
  INSERT INTO login_lockouts (cpf_key) VALUES ($1) ON CONFLICT DO NOTHING
  SELECT ... FROM login_lockouts WHERE cpf_key = $1 FOR UPDATE
  resultado = reserveAttempt(registro, agora)         -- função pura (domain/lockout.ts)
  se LOCKED: COMMIT e responde 429 (nada é gravado)
  senão: UPDATE login_lockouts SET ... ; COMMIT
(chamada ao Cognito, fora de qualquer transação)
T2 (liquidação)
  sucesso:  SELECT ... FOR UPDATE; zera falhas, nível e bloqueio; grava a família do refresh token; COMMIT
  credencial recusada: nada a fazer (a reserva já contou)
  provedor indisponível: SELECT ... FOR UPDATE; releaseReservation; COMMIT
```
- **Atomicidade por CPF:** o `FOR UPDATE` serializa as reservas do mesmo CPF entre as tasks. Com 10 tentativas paralelas, as reservas entram uma a uma: as três primeiras passam, a terceira aplica o bloqueio, e as demais encontram `locked_until` no futuro e respondem `LOGIN_LOCKED` sem chamar o Cognito. Como o bloqueio da terceira é gravado **antes** de ela chamar o Cognito, o limite de 3 chamadas por janela vale mesmo com a chamada em andamento.
- **`releaseReservation`** subtrai só a falha daquela reserva. O bloqueio só é desfeito se foi aquela reserva que o provocou e o registro não mudou desde então (comparação por `updated_at`). Uma reserva concorrente nunca é desfeita por outra.
- **Isolamento:** `READ COMMITTED` basta, porque cada leitura que decide algo usa `FOR UPDATE`.
- **Falha da task entre T1 e T2:** a tentativa fica contada (falha fechada, U4-NFR-CON-07). Só endurece o bloqueio.
- **Funções puras e testáveis** em `modules/auth/domain/lockout.ts`: `lockDuration`, `reserveAttempt`, `settleSuccess` e `releaseReservation`, sem I/O e sem relógio global (o relógio é parâmetro).
- **Limites por IP** (`login:ip`, `login-cpf-distinct:ip`) usam o `RateLimiter` da U2 e são conferidos **antes** da T1.
## 2. Sessão e família de refresh tokens (U4-NFR-SEG-07, decisões 3 a 5)
Um serviço único, `SessionService`, com `issue`, `refresh` e `revoke`, usado pelo login, pela criação de conta (U2) e pelas rotas de renovação e de logout.
**Tabela `refresh_token_families`:** `token_hash` (SHA-256 do refresh token, único), `family_id`, `account_id`, `issued_at`, `replaced_at`, `revoked_at`.
**`issue(accountId, tokens)`:** grava o hash do refresh token numa família nova, na mesma transação que zera o bloqueio (login) ou que cria a conta (U2). Se a gravação falha, a requisição responde `500` (falha fechada) e, no login, a reserva continua contada.
**`refresh(refreshToken)`:**
```
1. hash = sha256(refreshToken); linha = busca por token_hash
2. se linha existe:
     se linha.revoked_at ou família revogada: 401 INVALID_REFRESH_TOKEN
     se linha.replaced_at e agora - replaced_at > 12 s:   -- 10 s do Cognito + 2 s de folga
         REUSO: RevokeToken do token vivo mais novo da família (Cognito),
                marca a família como revogada, emite RefreshReuseDetected, 401
3. chama GetTokensFromRefreshToken (timeout 5 s, até 2 repetições só para erro temporário)
     NotAuthorized (vencido, revogado, inválido): 401 INVALID_REFRESH_TOKEN
     indisponível: 503 PROVIDER_UNAVAILABLE
4. transação: marca linha.replaced_at = agora (se ainda nulo), grava o hash do novo token na mesma família
     (token desconhecido por ser anterior à U4: cria a família com a conta do `sub` do novo access token)
5. 200 { accessToken, refreshToken, accessExpiresIn }
```
- **Dentro da tolerância de 12 s**, o mesmo token antigo devolve outro par válido (repetição legítima do app em rede ruim). A família passa a ter dois filhos vivos, e a revogação por reuso revoga ambos.
- **`revoke(accountId, refreshToken)`:** acha a linha pelo hash. Só chama `RevokeToken` e marca a família como revogada se `linha.account_id` é a conta do JWT. Token desconhecido, de outra conta ou já revogado: nada acontece. Responde `204` sempre (U4-NFR-SEG-10).
- **Nenhum token em claro** é gravado, logado ou enviado a métrica. O hash não vai para log.
- **Validade total:** a rotação do Cognito não estende os 7 dias do login, e a limpeza apaga as famílias com mais de 7 dias de `issued_at` do primeiro token.
- **Mock:** `MockIdentityProvider` implementa os mesmos `refresh`, `revoke` e `ownerOf`, com rotação, tolerância (configurável nos testes) e reuso em memória. O contrato é testado contra o mock e contra o adapter do Cognito com um cliente de SDK falso (U4-NFR-MAN-03).
## 3. Tempo igual para CPF com e sem conta (U4-NFR-SEG-03, pergunta 2 A, decisão 7)
- **Nome inexistente por chamada.** Para CPF sem conta, `authenticate` recebe um UUID novo como usuário. Nenhum usuário fictício acumula falhas no Cognito.
- **`PreventUserExistenceErrors` ligado** no app client (U1b). O Cognito devolve `NotAuthorizedException` igual para usuário inexistente e para senha errada, e o adapter mapeia as duas para `null`.
- **Piso de tempo nas respostas de erro de credencial.** `INVALID_CREDENTIALS` só é enviada depois de `LOGIN_FAILURE_MIN_MS` (600 ms por padrão), medido desde o início da requisição com o relógio monotônico (`process.hrtime`). A espera é um `await` (não ocupa CPU). O piso não vale para sucesso, bloqueio, `503` nem `429`. Se a requisição já passou do piso, responde na hora.
- **Mock:** o `scrypt` roda para usuário existente e para inexistente (contra um hash fictício calculado uma vez), e o piso vale igual.
- **Medição:** a diferença de mediana entre as duas respostas, com o piso aplicado, deve ficar abaixo de 50 ms. A medição manual de 200 chamadas contra o Cognito real roda no Build and Test. Se a diferença passar de 50 ms, o piso sobe (`LOGIN_FAILURE_MIN_MS`) sem mudar o código.
- **Resposta idêntica:** mesmo status, mesmo corpo (`code: INVALID_CREDENTIALS`, `instance` diferente por requisição) e mesmos cabeçalhos. Um teste de propriedades compara as duas respostas campo a campo, ignorando `instance`.
## 4. Resiliência das chamadas ao Cognito (U4-NFR-CON-01 a 10)
| Chamada | Timeout | Repetição | Breaker |
|---|---|---|---|
| `AdminInitiateAuth` (login) | 5 s | Até 2, recuo crescente com variação, só erro temporário | Breaker do Cognito da U2 |
| `GetTokensFromRefreshToken` | 5 s | Até 2, mesmo critério | O mesmo |
| `RevokeToken` | 5 s | Nenhuma | O mesmo |
- **Credencial recusada** (`NotAuthorizedException`, `UserNotFoundException`) não é erro temporário, não é repetida e não conta para o breaker.
- **Reserva única:** a T1 roda uma vez antes das repetições. Repetir a chamada ao Cognito nunca soma erro de senha.
- **Breaker aberto ou indisponibilidade:** login e renovação devolvem `503 PROVIDER_UNAVAILABLE` e `releaseReservation` desfaz a tentativa. O logout continua apagando os tokens do aparelho (R-OUT-02).
- **Orçamento de tempo do login:** reserva (50 ms) + Cognito (5 s e duas repetições no pior caso) cabe nos 15 s do cliente do app. O p95 de 2 s vale para o caso normal.
## 5. Limites de taxa (U4-NFR-SEG-05)
| Nome do limite | Limite | Janela | Subject |
|---|---|---|---|
| `login:ip` | 20 | 1 min | IP do cliente (U2) |
| `login-cpf-distinct:ip` | 100 CPFs distintos | 1 h | IP do cliente, com o HMAC do CPF como valor distinto |
| `refresh:ip` | 60 | 1 min | IP do cliente |
Estouro responde `429 RATE_LIMITED` com `retryAt` e emite `RateLimited{Limit=<nome>}`. Os contadores usam o `RateLimiter` e a tabela `rate_limit_counters` da U2. O bloqueio por CPF (seção 1) é independente deles.
## 6. Métricas e alarmes
Todos vão ao tópico SNS da U1 por e-mail (pergunta 1, A).
| Alarme | Condição | Severidade |
|---|---|---|
| Falhas de login em massa | `LoginFailed` acima de 50 em 5 min | SEV3 |
| Muitos bloqueios | `LoginLocked` acima de 10 em 10 min | SEV3 |
| Reuso de refresh token | `RefreshReuseDetected` acima de 0 em 5 min | SEV2 |
| Falha de revogação no logout | `LogoutRevokeFailed` acima de 5 em 15 min | SEV3 |
| Cognito com breaker aberto | alarme `IdentityProviderUnavailable` da U2 (cobre login e renovação) | SEV2 |
| Erros 5xx no login | respostas 5xx de `POST /v1/auth/sessions` acima de 5% em 15 min, com pelo menos 20 requisições | SEV2 |
| Limpeza parada | `JobRun{Job=AuthCleanupJob,Outcome=OK}` igual a 0 em 3 h | SEV3 |
Métricas de negócio (EMF da U1, namespace `KycOnboarding`, **sem dimensão de conta, CPF, IP ou token**):
| Métrica | Dimensões | Quando |
|---|---|---|
| `LoginSucceeded` | | Login aceito |
| `LoginFailed` | | Credencial recusada |
| `LoginLocked` | `Level` | Bloqueio aplicado, com o nível (1 a 9) |
| `LoginReservationReleased` | | Reserva devolvida por indisponibilidade do provedor |
| `RefreshSucceeded` | | Renovação aceita |
| `RefreshReuseDetected` | | Reuso fora da tolerância |
| `LogoutRevokeFailed` | | Revogação no servidor falhou |
O dashboard do CloudWatch (U1b) ganha a seção "Acesso": logins por resultado, bloqueios por nível, reuso de refresh token e o tempo do login (p50 e p95).
## 7. Registro de tentativas de login (SECURITY-14, pergunta 3 A)
- Uma linha por tentativa, com `code` (`LOGIN_OK`, `LOGIN_FAILED`, `LOGIN_LOCKED`), `level`, `subject` (os **8 primeiros caracteres** do `cpf_key`), `clientIp` (já reduzido pela U2: IPv6 em /64) e `correlationId`. O `account_id` só aparece em `LOGIN_OK`.
- Nunca CPF, senha, tokens, a chave inteira nem o hash de refresh token. O `redact` do pino ganha `cpfKey` e `tokenHash`.
- **Amostragem:** `LOGIN_FAILED` e `LOGIN_LOCKED` seguem a amostragem da U3 (no máximo 1 linha por `code` e IP a cada 10 s). O restante só soma na métrica. `LOGIN_OK` é uma linha por login.
- `RefreshReuseDetected` sempre gera uma linha (sem amostragem), com o `account_id`, o `family_id` e o `correlationId`.
## 8. Rotina de limpeza (pergunta 4 A)
`AuthCleanupJob` (trava **2007**, a cada hora, lotes de 500, timeout de 2 min), no worker:
- apaga de `login_lockouts` as linhas com `locked_until` vencido ou nulo **e** `last_failure_at` anterior a 24 h
- apaga de `refresh_token_families` as famílias cujo `issued_at` mais antigo passou de 7 dias, ou que foram revogadas há mais de 24 h
- registra `JobRun` e o resultado como as outras rotinas da U1
## 9. Segurança operacional
- **Rotas públicas** (`POST /v1/auth/sessions` e `.../refresh`) declaram o motivo no registro de rotas (U4-NFR-SEG-01). Corpos com schema estrito do zod e limite de 100 KB do `express.json` global.
- **Configuração de início** (`loadConfig`): `LOGIN_FAILURE_MIN_MS` (padrão 600, mínimo 0, máximo 5000) e os três limites da U4. Com `ADAPTER_IDENTITY=real`, a API continua exigindo as variáveis do Cognito da U2.
- **App client do Cognito (U1b):** `RefreshTokenRotation` ligado com tolerância de 10 s, `REFRESH_TOKEN_AUTH` desligado, `PreventUserExistenceErrors` ligado, validade do access token de 15 min e do refresh token de 7 dias.
- **Sem lista de revogação de access token** (risco aceito U4-NFR-SEG-08): o `jwtAuthenticator` continua validando só assinatura, emissor, audiência, uso e validade.
## 10. App
- **Motivo da sessão vencida:** o `SessionProvider` guarda `expiredReason: 'expired' | null`. O cliente HTTP, quando a renovação falha, chama `onSessionExpired`, que marca o motivo e limpa a sessão. A tela de login mostra a faixa "Sua sessão expirou. Entre novamente." e apaga o motivo ao entrar ou ao sair da tela (decisão 8).
- **Uma só renovação por vez** no cliente HTTP (U1). A tolerância de 10 s cobre a repetição.
- **Saída:** `useSignOut` chama `removePushToken` e `logout` com 5 s cada, em sequência, ignora falhas, limpa a sessão e o cache do TanStack e navega ao login.
- **Bloqueio na tela:** `useSecondsUntil(retryAt)` (U2) atualiza o texto e libera o botão quando o tempo acaba.
## 11. Desempenho
| Rota | Meta | Onde o tempo vai |
|---|---|---|
| `POST /v1/auth/sessions` | p95 abaixo de 2 s | T1 (menos de 50 ms) + Cognito (~400 ms) + T2 (menos de 50 ms). Credencial errada responde depois do piso de 600 ms |
| `POST /v1/auth/sessions/refresh` | p95 abaixo de 1 s | Uma leitura por hash + Cognito (~400 ms) + uma gravação |
| `DELETE /v1/auth/sessions/current` | p95 abaixo de 1 s | Uma leitura por hash + `RevokeToken` (~300 ms) |
| `GET /v1/home` | p95 abaixo de 300 ms | Uma leitura da conta (por `id`) |
**Índices (migração `004_auth_sessions`):** `login_lockouts(cpf_key)` (chave primária), `login_lockouts(last_failure_at)` para a limpeza, `refresh_token_families(token_hash)` único, `refresh_token_families(family_id)` e `refresh_token_families(account_id)`.
## 12. Conformidade das extensões
| Extensão | Situação |
|---|---|
| Security | SECURITY-03 (logs sem dado sensível, `redact` ampliado), 08 (rotas públicas documentadas, autorização por conta do token, reserva por CPF, sem enumeração), 10 (sem dependência nova), 11 (limites por IP e bloqueio por CPF), 12 (configuração do Cognito em IaC na U1b), 13 (retenção e limpeza), 14 (alarmes e registro de tentativas) e 15 (falha fechada). SECURITY-01, 02, 06 e 07 dependem da U1b. |
| Resiliency | RESILIENCY-10 (timeouts, repetições, breaker e comportamento degradado), RESILIENCY-05 (métricas e alarmes) e RESILIENCY-09 (capacidade). Cenários de teste RT-17 a RT-21 no `operations-addendum.md`. |
| PBT | PBT-01 (candidatos: escada do bloqueio, reserva e devolução, modelo de rotação e reuso, primeiro nome, igualdade das respostas), PBT-09 (fast-check). Os testes entram na Code Generation. |
Nenhuma regra está bloqueando neste estágio.
