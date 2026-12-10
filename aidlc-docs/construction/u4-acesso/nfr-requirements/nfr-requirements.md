# Requisitos não funcionais: U4 Acesso
Decisões do `u4-acesso-nfr-requirements-plan.md`: o usuário aprovou o plano (todas as respostas A, as 6 recomendações) e as 9 decisões assumidas. Os requisitos da U1, da U2 e da U3 continuam valendo e não são repetidos aqui. As regras `R-xxx` estão em `u4-acesso/functional-design/business-rules.md`.
## Segurança e LGPD
| ID | Requisito | Regra |
|---|---|---|
| U4-NFR-SEG-01 | **Rotas públicas.** `POST /v1/auth/sessions` e `POST /v1/auth/sessions/refresh` são públicas, cada uma com o motivo documentado no registro de rotas ("login com CPF e senha, protegido por limite de taxa e bloqueio" e "autenticada pelo refresh token"). Toda outra rota da U4 usa o autenticador `jwt`. Rota sem declaração de acesso impede a inicialização (U1). | SECURITY-08 |
| U4-NFR-SEG-02 | **Bloqueio progressivo correto sob concorrência.** O estado fica em `login_lockouts` no PostgreSQL. A reserva da tentativa e a conferência do bloqueio são uma operação atômica (R-LCK-04). Com 1 a 4 tasks e 10 tentativas paralelas do mesmo CPF, o provedor recebe no máximo 3 chamadas por janela de bloqueio. A chamada ao Cognito nunca acontece com a transação aberta. | SECURITY-11, NFR-SEC-09 |
| U4-NFR-SEG-03 | **Sem enumeração de CPF.** CPF com e sem conta recebem o mesmo status, o mesmo corpo, os mesmos cabeçalhos, o mesmo bloqueio e o mesmo número de chamadas ao provedor. Para CPF sem conta o backend autentica um usuário fictício fixo (no mock, o scrypt roda contra um hash fictício). A diferença de mediana de tempo medida contra o Cognito fica abaixo de 50 ms (U4-NFR-MAN-05). | SECURITY-08, AUT-01 |
| U4-NFR-SEG-04 | **CPF e senha fora dos logs e das métricas.** A chave do bloqueio é o HMAC-SHA256 do CPF com o pepper (`RATE_LIMIT_PEPPER`) e o prefixo `login-lockout:`. O CPF, a senha, os tokens, a chave do bloqueio e o corpo da requisição de login nunca vão para log, métrica ou resposta. O `redact` do pino já cobre `password`, `cpf`, `refreshToken`, `accessToken` e `authorization`; a U4 acrescenta `cpfKey`. O hash do refresh token também não é logado. | SECURITY-03, LGPD |
| U4-NFR-SEG-05 | **Limites de taxa** (R-LIM): `login:ip` (20 por minuto), `login-cpf-distinct:ip` (100 CPFs distintos por hora) e `refresh:ip` (60 por minuto), todos configuráveis por ambiente, com a métrica `RateLimited` por nome do limite. O limite por IP é conferido antes do bloqueio por CPF. | SECURITY-11 |
| U4-NFR-SEG-06 | **Bloqueio proposital de terceiros.** O bloqueio vale só para o login com senha: sessão aberta e renovação continuam funcionando. O nível volta a zero depois de 24 horas sem erros, e o bloqueio nunca passa de 24 horas. | NFR-SEC-09, AUT-05 |
| U4-NFR-SEG-07 | **Rotação e reuso do refresh token.** O app client do Cognito usa rotação de refresh token com tolerância de 10 s para repetição. Cada renovação devolve um novo token, e a validade total continua sendo 7 dias contados do login (a rotação não a estende). Um token já substituído, reapresentado depois da tolerância, recusa a renovação, revoga a família no Cognito (`RevokeToken` do último token vivo), marca a família como revogada, emite `RefreshReuseDetected` e gera alarme. A tabela `refresh_token_families` guarda só o SHA-256 do token, nunca o token. | SECURITY-08, NFR-SEC-10, AUT-02 |
| U4-NFR-SEG-08 | **Risco aceito: access token depois do logout.** O access token (15 min) continua válido depois do logout ou da revogação, porque o backend o valida só por assinatura, emissor, audiência e validade, sem lista de revogados. O token é apagado do aparelho no logout. O risco fica registrado e é aceito. | NFR-SEC-10 |
| U4-NFR-SEG-09 | **Armazenamento no aparelho.** Os tokens ficam só no armazenamento seguro (Keychain e Keystore), como na U1. O CPF digitado no login não é gravado, e o repasse do cadastro para o login é só em memória e de uso único (R-APP-02). A senha nunca é preenchida pelo app, e é apagada do estado depois do envio. | OWASP MASVS, NFR-SEC-06 |
| U4-NFR-SEG-10 | **Logout.** A revogação confere que o refresh token pertence à conta do JWT e responde `204` sempre, sem revelar se o token existe ou é de outra conta. A falha da revogação não impede a saída do aparelho e gera `LogoutRevokeFailed`. | SECURITY-08 |
| U4-NFR-SEG-11 | **Tela inicial.** `GET /v1/home` recusa com `403 ACCOUNT_NOT_APPROVED` qualquer conta que não seja `APROVADA`, sem corpo de dados. Devolve só o primeiro nome, nunca CPF, e-mail, renda, endereço ou celular. | SECURITY-08, AUT-06 |
| U4-NFR-SEG-12 | **Alarmes.** Métricas com alarme: `LoginFailed` (taxa), `LoginLocked` (bloqueios em pouco tempo), `RefreshReuseDetected` (qualquer ocorrência) e `LogoutRevokeFailed` (taxa). Limites e destinos ficam no NFR Design. | SECURITY-14 |
| U4-NFR-SEG-13 | **Retenção (LGPD).** `login_lockouts` guarda só HMAC do CPF, contadores e datas, e a rotina `LoginLockoutCleanupJob` apaga as linhas sem bloqueio vigente e sem falha nas últimas 24 horas. `refresh_token_families` guarda só hashes e datas, e a mesma rotina (ou outra, definida no NFR Design) apaga as famílias com mais de 7 dias de vida. Nenhuma das duas tabelas tem dado pessoal em claro. | LGPD, NFR-SEC-01 |
| U4-NFR-SEG-14 | **Cadeia de suprimentos.** Sem dependência nova no backend nem no app. Usa `GetTokensFromRefreshToken` e `RevokeToken` do SDK do Cognito que já existe (`@aws-sdk/client-cognito-identity-provider`, versão fixada). | SECURITY-10 |
| U4-NFR-SEG-15 | **Configuração do Cognito (U1b).** O app client precisa de rotação de refresh token ligada (`RefreshTokenRotation: ENABLED`, tolerância de 10 s), do fluxo `REFRESH_TOKEN_AUTH` desligado e de validade de 7 dias para o refresh token e de 15 minutos para o access token. A configuração entra nas pendências da U1b e é verificada no Build and Test. | SECURITY-12, U1b |
## Desempenho
| ID | Requisito | Meta |
|---|---|---|
| U4-NFR-DES-01 | `POST /v1/auth/sessions` (login), com o Cognito | p95 abaixo de 2 s |
| U4-NFR-DES-02 | `POST /v1/auth/sessions/refresh` | p95 abaixo de 1 s |
| U4-NFR-DES-03 | `DELETE /v1/auth/sessions/current` | p95 abaixo de 1 s |
| U4-NFR-DES-04 | `GET /v1/home` | p95 abaixo de 300 ms |
| U4-NFR-DES-05 | Reserva da tentativa de login (transação do bloqueio) | p95 abaixo de 50 ms |
| U4-NFR-DES-06 | Volume | Pico de 20 logins por segundo com 2 a 4 tasks. O limite de 20 por minuto por IP contém a varredura antes disso. |
## Escalabilidade e disponibilidade
| ID | Requisito | Regra |
|---|---|---|
| U4-NFR-ESC-01 | **Bloqueio e famílias no PostgreSQL.** Sem Redis nem outro armazenamento novo. As gravações respeitam o pool da U1, e a linha de bloqueio é travada por CPF só durante a transação curta da reserva. | U1-NFR-ESC-04 |
| U4-NFR-ESC-02 | **Rotina de limpeza** com o advisory lock da U1 (trava 2007), então mais tasks do worker não duplicam o trabalho. | |
| U4-NFR-DIS-01 | **Meta de disponibilidade da U1 (99,9%).** Cognito fora do ar impede login e renovação (`503`), mas não derruba quem já tem access token válido e não afeta as outras rotas. A reserva é devolvida, então a indisponibilidade nunca bloqueia ninguém. | NFR-RES-01 |
## Confiabilidade (RESILIENCY-10)
| ID | Chamada | Timeout | Repetição | Circuit breaker |
|---|---|---|---|---|
| U4-NFR-CON-01 | Cognito, autenticar (login) | 5 s | Até 2, com recuo crescente e variação aleatória, só para erro temporário (5xx, timeout, limite de taxa do Cognito). Credencial recusada não é repetida | O mesmo breaker do Cognito da U2. Credencial recusada não conta |
| U4-NFR-CON-02 | Cognito, renovar (`GetTokensFromRefreshToken`) | 5 s | Até 2, mesmo critério | O mesmo breaker |
| U4-NFR-CON-03 | Cognito, revogar (`RevokeToken`) | 5 s | Nenhuma (uma tentativa) | O mesmo breaker |
| U4-NFR-CON-04 | Banco | Política da U1 | | |
Valores configuráveis por ambiente.
| ID | Requisito | Meta |
|---|---|---|
| U4-NFR-CON-05 | Cognito indisponível ou breaker aberto | Login e renovação respondem `503 PROVIDER_UNAVAILABLE`, a reserva da tentativa é devolvida (nenhuma pessoa é bloqueada por falha do provedor), e sai o alarme da U2. O logout segue normal para o aparelho. |
| U4-NFR-CON-06 | Repetição da chamada ao Cognito | A reserva da tentativa acontece uma só vez, antes das repetições, então repetir a chamada nunca soma erro de senha. |
| U4-NFR-CON-07 | Queda da task entre a reserva e a resposta | A tentativa fica contada como erro (falha fechada), o que só endurece o bloqueio. |
| U4-NFR-CON-08 | Concorrência | A reserva é atômica por CPF. Dois logins corretos simultâneos zeram o estado sem perder a contagem. O logout repetido é idempotente. |
| U4-NFR-CON-09 | App sem rede ou com servidor lento | Login com o tempo de 15 s do cliente HTTP e mensagem de rede ou de tempo esgotado, com o botão liberado. Saída com 5 s por chamada e falha ignorada. |
| U4-NFR-CON-10 | Repetição pelo app na tolerância de 10 s da rotação | Uma renovação repetida dentro dos 10 s devolve um token válido e não é tratada como reuso. |
## Manutenibilidade e testes
| ID | Requisito | Meta |
|---|---|---|
| U4-NFR-MAN-01 | Cobertura | 80% de linhas em cada workspace, como nas outras unidades |
| U4-NFR-MAN-02 | Testes de propriedades (fast-check, seed registrada) | Escada do bloqueio: duração nunca diminui com o nível, nunca passa de 24 h, dobra até o teto (PBT-05, PBT-03). Reserva, sucesso e devolução: o reset sempre volta ao estado inicial e 3 erros seguidos bloqueiam (PBT-06, PBT-03). Concorrência da reserva contra um modelo (PBT-04). Rotação e reuso do refresh token contra um modelo, incluindo a tolerância (PBT-06). Primeiro nome (PBT-05). |
| U4-NFR-MAN-03 | Testes de contrato do Cognito | O adapter com um cliente de SDK falso: sucesso, `NotAuthorizedException`, usuário inexistente, 5xx, timeout e limite de taxa, para login, renovação e revogação. |
| U4-NFR-MAN-04 | Integração com PostgreSQL | Bloqueio com tentativas paralelas e duas conexões simulando 2 tasks, decaimento de 24 h, limpeza, famílias de refresh token, `GET /v1/home` por status e login completo pelo HTTP com o mock. |
| U4-NFR-MAN-05 | Prova de tempo igual para CPF com e sem conta | (1) teste que compara o número de chamadas ao provedor e o trabalho do mock nos dois casos, (2) teste de propriedades que compara corpo e cabeçalhos, (3) medição manual na fase Build and Test, com 200 chamadas de cada tipo contra o Cognito, diferença de mediana abaixo de 50 ms. |
| U4-NFR-MAN-06 | Automação de interface (NFR-TST-07) | Appium com os mocks: login em cada status (CPF terminado em 0 a 9), erro de credencial, bloqueio na 3ª tentativa com um CPF de conta nova, e logout. iOS agora, Android pela CI. |
## Usabilidade
| ID | Requisito | Meta |
|---|---|---|
| U4-NFR-USA-01 | Tela de login | Rótulo de acessibilidade em todo botão e campo, mensagens com `accessibilityRole="alert"`, alvo de toque de pelo menos 44 pontos, fonte do sistema e área segura, como na U2 |
| U4-NFR-USA-02 | Mensagens | pt-BR por `code`: "CPF ou senha inválidos", bloqueio com o horário no fuso do aparelho (com a data se não for hoje), "Sua sessão expirou. Entre novamente." e "Muitas tentativas. Tente novamente em instantes." Nenhuma delas cita a existência do CPF nem o número de tentativas restantes. |
| U4-NFR-USA-03 | Gerenciador de senhas | O campo de CPF e o de senha declaram `textContentType` e `autoComplete` de usuário e de senha, sem preenchimento próprio do app. |
| U4-NFR-USA-04 | Bloqueio | O botão "Entrar" fica desabilitado até o horário liberado, e a tela diz por quê. |
| U4-NFR-USA-05 | Saída | O botão "Sair" tem rótulo de acessibilidade e fica desabilitado enquanto a saída corre. |
## Conformidade das extensões neste estágio
| Extensão | Situação |
|---|---|
| Security | Requisitos acima atendem SECURITY-03, 08, 10, 11, 12, 13 e 14 para a U4. SECURITY-01, 02, 06 e 07 dependem da U1b. SECURITY-04 e SECURITY-05 são N/A ou herdados (sem HTML; validação de entrada pelos schemas estritos da U1). SECURITY-15 é atendido pelo tratamento seguro de falhas (o provedor fora do ar devolve a reserva e não bloqueia ninguém). |
| Resiliency | RESILIENCY-10 (timeouts, repetições e breaker do Cognito, com comportamento degradado definido), RESILIENCY-05 (métricas e alarmes) e RESILIENCY-09 (volume e capacidade). Os cenários de teste de resiliência do Cognito entram no NFR Design e são executados em Operations. |
| PBT | PBT-01 (candidatos identificados), PBT-09 (fast-check) e os requisitos de teste de propriedades acima. Os testes entram na Code Generation. |
Nenhuma regra está bloqueando neste estágio.
