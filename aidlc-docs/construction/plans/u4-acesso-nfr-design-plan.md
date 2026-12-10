# NFR Design Plan: U4 Acesso
**Base:** os requisitos não funcionais aprovados (`aidlc-docs/construction/u4-acesso/nfr-requirements/`), o Functional Design da U4 e os padrões já definidos nas unidades anteriores (política `cognitoPolicy` e circuit breaker da U1 e da U2, limitador de taxa em PostgreSQL, trava de rotinas, métricas EMF, alarmes por SNS e runbooks).
**O que o NFR Design da U4 precisa decidir:**
- como a reserva da tentativa de login fica atômica e curta, com 1 a 4 tasks
- como o login, a renovação e o logout conversam com o Cognito (rotação de refresh token) e com a tabela de famílias
- como provar e manter o tempo igual para CPF com e sem conta
- os alarmes, as métricas e os runbooks
**Um achado que muda um detalhe do Functional Design (pergunta 2):** o Cognito bloqueia por conta própria um usuário depois de 5 senhas erradas seguidas (bloqueio temporário e crescente). O Functional Design previa autenticar **um usuário fictício fixo** para CPF sem conta. Esse usuário fictício ficaria bloqueado pelo Cognito depois de poucas tentativas, e a resposta dele passaria a ser mais rápida que a dos outros, o que revelaria que o CPF não existe. A pergunta 2 propõe uma saída.
As perguntas abaixo fecham o que falta. Cada uma indica a opção que recomendo. No fim, a seção "Decisões que tomei sem perguntar" lista o que vou adotar se você não discordar.
## Perguntas
## Question 1
Quais são os alarmes da U4 e a severidade de cada um? Todos vão ao tópico SNS da U1, por e-mail, como na U3.
A) Adoto a tabela abaixo (valores configuráveis):

| Alarme | Condição | Severidade |
|---|---|---|
| Falhas de login em massa | `LoginFailed` acima de 50 em 5 min | SEV3 |
| Muitos bloqueios | `LoginLocked` acima de 10 em 10 min | SEV3 |
| Reuso de refresh token | `RefreshReuseDetected` acima de 0 em 5 min | SEV2 |
| Falha de revogação no logout | `LogoutRevokeFailed` acima de 5 em 15 min | SEV3 |
| Cognito com breaker aberto | alarme `IdentityProviderUnavailable` da U2, que já cobre login e renovação | SEV2 |
| Erros 5xx no login | respostas 5xx de `POST /v1/auth/sessions` acima de 5% em 15 min, com pelo menos 20 requisições | SEV2 |
| Limpeza parada | `JobRun{Job=AuthCleanupJob,Outcome=OK}` igual a 0 em 3 h | SEV3 |

B) Só os alarmes de reuso de refresh token e de breaker aberto.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Os limiares são baixos o bastante para o volume do workshop e cobrem os quatro sinais que o SECURITY-14 pede (falhas repetidas, bloqueio, token suspeito e provedor fora).
[Answer]: A (resposta no chat: "siga as recomendações")
## Question 2
Como tratar o CPF sem conta sem que o Cognito o denuncie pelo tempo ou pelo bloqueio próprio dele?
A) **Nome inexistente diferente a cada chamada, mais um piso de tempo nas respostas de erro.**
- Para CPF sem conta, o backend chama o `AdminInitiateAuth` com um nome de usuário inexistente gerado na hora (por exemplo, um UUID novo). Assim nenhum usuário fictício acumula falhas nem é bloqueado pelo Cognito.
- O app client do Cognito liga `PreventUserExistenceErrors`, para o Cognito responder igual (credencial recusada) para usuário inexistente e para senha errada (item de configuração da U1b).
- Toda resposta `401 INVALID_CREDENTIALS` só sai depois de um piso de tempo (600 ms por padrão, `LOGIN_FAILURE_MIN_MS`), medido desde o início da requisição. Isso esconde diferenças menores que o piso, mesmo que o Cognito responda mais rápido para usuário inexistente. O piso não vale para sucesso nem para bloqueio.
- A medição manual de 200 chamadas (U4-NFR-MAN-05) confirma, no Build and Test, que a diferença de mediana fica abaixo de 50 ms com o piso aplicado. No mock, o scrypt com hash fictício roda nos dois casos, e o piso vale igual.
B) **Usuário fictício fixo**, como estava no Functional Design, aceitando que o Cognito pode bloqueá-lo depois de 5 falhas e que a resposta dele fica diferente.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. O piso de tempo é a defesa que não depende do comportamento interno do Cognito. A troca de "usuário fictício fixo" por "nome inexistente por chamada" preserva o requisito do Functional Design (autenticar um usuário que não existe), então só ajusta a redação da R-LGN-04.
[Answer]: A (resposta no chat: "siga as recomendações")
## Question 3
O que o log registra de cada tentativa de login (SECURITY-14 pede registro das tentativas de autenticação, sem dado sensível)?
A) Uma linha por tentativa com: resultado (`LOGIN_OK`, `LOGIN_FAILED`, `LOGIN_LOCKED`), nível de bloqueio, `account_id` só em sucesso, **os 8 primeiros caracteres da chave do bloqueio** (para ligar várias tentativas do mesmo CPF sem identificá-lo), o IP do cliente já reduzido pela U2 (IPv6 em /64) e o `correlationId`. Nunca CPF, senha, tokens nem a chave inteira. Falhas e bloqueios seguem a amostragem da U3 (no máximo 1 linha por motivo a cada 10 s por IP; o resto só soma na métrica).
B) Sem o prefixo da chave e sem o IP, só o resultado.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. O prefixo de 8 caracteres de um HMAC não permite recuperar o CPF e permite perceber um ataque a um mesmo CPF. O IP é necessário para investigar abuso, e a retenção dos logs segue a da U1.
[Answer]: A (resposta no chat: "siga as recomendações")
## Question 4
Quantas rotinas de limpeza no worker a U4 acrescenta?
A) **Uma só**, `AuthCleanupJob` (trava 2007, a cada hora, lotes de 500, timeout de 2 min), que apaga as linhas de `login_lockouts` sem bloqueio vigente e com última falha há mais de 24 h, e as famílias de `refresh_token_families` com mais de 7 dias.
B) Duas rotinas separadas, uma por tabela (travas 2007 e 2008).
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. As duas limpezas são pequenas e têm o mesmo ritmo. Uma rotina só reduz o número de travas, de alarmes e de runbooks.
[Answer]: A (resposta no chat: "siga as recomendações")
## Question 5
Qual o escopo dos cenários de resiliência e de segurança da U4 que o plano de Operations vai executar?
A) Cinco cenários novos (RT-17 a RT-21): Cognito fora do ar no login, na renovação e no logout (ninguém é bloqueado e o logout sai do mesmo jeito); task encerrada entre a reserva e a resposta (a tentativa conta); 4 tasks com 10 tentativas paralelas do mesmo CPF (no máximo 3 chamadas ao Cognito); reuso de refresh token (família revogada e alarme); e CPF com e sem conta (mesma resposta e diferença de mediana abaixo de 50 ms).
B) Só os três primeiros.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Os dois últimos são os que provam o reuso e a ausência de enumeração, que são os pontos de maior risco da unidade.
[Answer]: A (resposta no chat: "siga as recomendações")
## Decisões que tomei sem perguntar
Se alguma não servir, diga qual e eu mudo antes de seguir.
1. **Reserva do bloqueio.** Uma transação curta: `INSERT ... ON CONFLICT DO NOTHING` do registro do CPF e depois `SELECT ... FOR UPDATE` dele. As regras da R-LCK-04 rodam numa função pura sobre o registro lido, e o resultado é gravado com um `UPDATE` na mesma transação. A transação fecha **antes** de chamar o Cognito. Nível de isolamento padrão (`READ COMMITTED`), que basta com o bloqueio da linha. A meta é p95 abaixo de 50 ms.
2. **Desfazer a reserva.** Quando o provedor está indisponível, `releaseReservation` roda numa segunda transação curta, com `SELECT ... FOR UPDATE`, e subtrai só a falha daquela reserva (e desfaz o bloqueio só se ele foi provocado por ela e o registro não mudou por outro motivo). Isso evita desfazer o trabalho de uma reserva concorrente.
3. **Login bem-sucedido.** A resposta só sai depois de gravar a família do refresh token (hash, conta, família, datas) e de zerar o bloqueio, numa transação. Se a gravação falhar, o login responde `500` (falha fechada) e a reserva continua contada. O mesmo caminho (`SessionService.issue`) é usado pela criação de conta da U2, para o refresh token do cadastro também ter família (e o logout conferir o dono).
4. **Renovação.** `SessionService.refresh` faz: (1) acha o hash do token na tabela; (2) se o token já foi substituído há mais de 12 s (os 10 s do Cognito mais 2 s de folga de relógio), é reuso: revoga a família no Cognito (`RevokeToken` do último token vivo), marca a família como revogada, emite a métrica e responde `401`; (3) se está dentro da tolerância ou ainda vivo, chama `GetTokensFromRefreshToken`; (4) grava o hash do novo token na mesma família, marca o antigo como substituído e responde. Token desconhecido (por exemplo, emitido antes da U4) é aceito pelo Cognito uma vez e passa a ter família a partir da renovação; a conta vem do `sub` do access token novo.
5. **Logout.** `SessionService.revoke(accountId, refreshToken)` confere o dono pela tabela de famílias, chama `RevokeToken` só se o dono é a conta do JWT, marca a família como revogada e responde `204` sempre.
6. **Circuit breaker.** O mesmo breaker do Cognito da U2 (por processo), compartilhado por criar usuário, autenticar, renovar e revogar. Credencial recusada não conta como falha. Cada task tem o seu.
7. **Piso de tempo.** O piso de 600 ms usa um `await` de espera sem ocupar CPU e é medido com o relógio monotônico do processo. Vale só para `INVALID_CREDENTIALS`. O limite de 20 logins por minuto por IP limita o número de requisições em espera por origem.
8. **App.** A mensagem de sessão vencida vem de um motivo guardado no estado da sessão (`expired`), definido quando a renovação falha e apagado ao entrar. O cliente HTTP continua com uma só renovação por vez (tolerância de 10 s cobre a repetição).
9. **Migração `004_auth_sessions`.** `login_lockouts` (chave primária `cpf_key`), `refresh_token_families` (`token_hash` único, `family_id`, `account_id`, `issued_at`, `replaced_at`, `revoked_at`) e os índices `refresh_token_families(family_id)` e `refresh_token_families(account_id)`. Aditiva e compatível com a versão anterior.
10. **Métricas.** EMF da U1, namespace `KycOnboarding`, sem dimensão de conta, CPF ou token: `LoginSucceeded`, `LoginFailed`, `LoginLocked` (com a dimensão `Level`), `RefreshReuseDetected`, `RefreshSucceeded`, `LogoutRevokeFailed` e `LoginReservationReleased`. O dashboard da U1b ganha a seção "Acesso" (logins por resultado, bloqueios por nível, reuso e tempo do login p50 e p95).
11. **Runbooks novos RB-19 a RB-23:** falhas de login em massa, muitos bloqueios, reuso de refresh token, falha de revogação e Cognito fora do ar no login. Entram no complemento de operações da U4.
## Passos do plano
- [x] Step 1: analisar os requisitos aprovados e os padrões herdados
- [x] Step 2: gerar as perguntas e as decisões assumidas
- [x] Step 3: coletar as respostas e resolver ambiguidades
- [x] Step 4: gerar `nfr-design-patterns.md` (reserva atômica, sessão e família de tokens, tempo igual, resiliência, alarmes, métricas e desempenho)
- [x] Step 5: gerar `logical-components.md` (componentes novos e os diagramas de fluxo)
- [x] Step 6: gerar `operations-addendum.md` (runbooks RB-19 a RB-23 e cenários RT-17 a RT-21)
- [x] Step 7: apresentar a mensagem de conclusão e aguardar a aprovação
