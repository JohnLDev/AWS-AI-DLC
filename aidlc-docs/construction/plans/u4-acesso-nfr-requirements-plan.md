# NFR Requirements Plan: U4 Acesso
**Base:** o Functional Design aprovado (`aidlc-docs/construction/u4-acesso/functional-design/`), os requisitos não funcionais globais (`requirements.md`) e os NFRs da U1, da U2 e da U3, que continuam valendo e não são repetidos.
**O que a U4 traz de novo para os requisitos não funcionais:**
- a rota de login, a mais exposta a ataque de força bruta e de enumeração de CPF
- um estado de bloqueio por CPF que precisa ser correto com 1 a 4 tasks em paralelo
- renovação e revogação de sessão com o Cognito (rotação do refresh token)
- uma rota que só responde para conta aprovada (`GET /v1/home`)
- uma tabela nova (`login_lockouts`) e uma rotina de limpeza no worker
**Conferido na documentação do Cognito (dezembro de 2026):**
- A rotação de refresh token é uma opção do app client (`RefreshTokenRotation` com `Feature: ENABLED`). Com ela ligada, cada renovação devolve um novo refresh token, e o anterior é invalidado depois de uma tolerância de até 60 segundos para repetição pelo cliente.
- Com a rotação ligada, a renovação precisa usar a operação `GetTokensFromRefreshToken`. O fluxo `REFRESH_TOKEN_AUTH` não funciona nesse app client.
- A rotação não estende a validade: o novo refresh token vale só pelo tempo que restava do original. Isso bate com os 7 dias do FR-12 contados do login.
- A documentação não descreve revogação automática da família quando um token já substituído é reapresentado. O `RevokeToken` revoga o refresh token informado. A regra R-SSN-03 (revogar a família no reuso) precisa, portanto, de controle próprio (Question 3).
- O SDK que o projeto já usa (`@aws-sdk/client-cognito-identity-provider`) traz `GetTokensFromRefreshToken` e `RevokeToken`.
As perguntas abaixo fecham o que falta. Cada uma indica a opção que recomendo. No fim, a seção "Decisões que tomei sem perguntar" lista o que vou adotar se você não discordar.
## Perguntas
## Question 1
Quais metas de desempenho valem para as rotas da U4? A base da U1 é p95 abaixo de 500 ms e p99 abaixo de 2 s.
A) Metas por rota:
- `POST /v1/auth/sessions` (login): p95 abaixo de 2 s, porque inclui a chamada ao Cognito (cerca de 400 ms) e a reserva da tentativa no banco
- `POST /v1/auth/sessions/refresh`: p95 abaixo de 1 s
- `DELETE /v1/auth/sessions/current`: p95 abaixo de 1 s
- `GET /v1/home`: p95 abaixo de 300 ms
- a reserva da tentativa de login (transação do bloqueio): p95 abaixo de 50 ms
B) Só a base da U1 para todas as rotas.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. O login tem meta própria porque depende do Cognito, e a transação do bloqueio precisa ser curta para não virar fila com tentativas simultâneas.
[Answer]: A (resposta no chat: "aprovado", lido como seguir as recomendações)
## Question 2
Quais timeouts, repetições e circuit breaker valem para as chamadas ao Cognito no login, na renovação e no logout (RESILIENCY-10)?
A) Reuso da política do Cognito da U1 (timeout de 5 s, até 2 repetições com recuo crescente e variação aleatória, só para erro temporário: 5xx, timeout e limite de taxa do Cognito), com o mesmo circuit breaker da U2. Credencial recusada (`NotAuthorizedException`) não é repetida e não conta para o breaker. A reserva da tentativa de login acontece uma só vez, antes das repetições, então repetir a chamada ao Cognito nunca soma erro de senha. O logout não repete (uma tentativa, 5 s). Breaker aberto devolve `503 PROVIDER_UNAVAILABLE`, devolve a reserva e sai o alarme.
B) Sem repetição no login (a pessoa toca de novo), com o mesmo restante.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. As repetições cobrem falhas curtas do Cognito sem custo para a pessoa, e a reserva única mantém a contagem do bloqueio correta.
[Answer]: A (resposta no chat: "aprovado", lido como seguir as recomendações)
## Question 3
Como detectar o reuso de um refresh token já substituído e revogar a sessão inteira (R-SSN-03)? O Cognito rotaciona o token, mas não revoga sozinho a família quando um token antigo volta.
A) Rotação nativa do Cognito (tolerância de 10 s para repetição pelo app) mais uma tabela própria, `refresh_token_families`, que guarda só o SHA-256 de cada refresh token emitido, a qual família ele pertence e se já foi substituído. Reuso fora da tolerância revoga o último token vivo da família no Cognito (`RevokeToken`), marca a família como revogada, emite o alarme e recusa a renovação. As linhas somem 7 dias depois do login (a validade máxima), pela rotina de limpeza. O token em si nunca é gravado.
B) Só a rotação nativa do Cognito. O token antigo é recusado pelo Cognito, mas a família não é revogada e não há alarme de reuso. Isso troca a regra R-SSN-03 por "recusar apenas" e pede a aprovação dessa mudança.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Mantém o que você aprovou no Functional Design com uma tabela pequena e sem dado pessoal. A B é mais simples, mas deixa um token vazado e usado antes da pessoa legítima sem detecção.
[Answer]: A (resposta no chat: "aprovado", lido como seguir as recomendações)
## Question 4
Depois do logout ou da revogação da família, o access token já emitido continua válido por até 15 minutos, porque o backend o valida só por assinatura e validade (sem consultar o Cognito a cada requisição).
A) Aceitar a janela de até 15 minutos, como está em R-SSN-04. O access token fica só em memória e no armazenamento seguro, e é apagado no logout. A janela é registrada como risco aceito.
B) Manter no banco uma lista de tokens revogados (pelos claims `jti` e `origin_jti`, com validade até a expiração), consultada em toda requisição autenticada.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. A lista exige uma leitura de banco em cada requisição de todas as unidades, e o ganho cobre só 15 minutos de um token que só quem tem acesso ao aparelho possui.
[Answer]: A (resposta no chat: "aprovado", lido como seguir as recomendações)
## Question 5
O app fica sem rede ou com o servidor lento durante o login. Qual é o tempo de espera do app no login e na saída?
A) Login: o tempo padrão do cliente HTTP da U1 (15 s). Saída: 5 s por chamada, com falha ignorada (R-OUT-02). Depois do tempo, o login mostra a mensagem de rede ou de tempo esgotado e libera o botão.
B) Login com 30 s, para redes ruins.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Os 15 s já cobrem a API com o Cognito lento (meta de 2 s mais as repetições) sem deixar a pessoa olhando uma tela parada.
[Answer]: A (resposta no chat: "aprovado", lido como seguir as recomendações)
## Question 6
Como provar nos testes que o tempo de resposta não revela se o CPF existe (AUT-01)? Cronometrar uma chamada é instável em teste automatizado.
A) Três níveis: (1) teste de unidade e de integração que comprova que CPF com e sem conta fazem o mesmo número de chamadas ao provedor de identidade e a mesma quantidade de trabalho no mock (scrypt com um hash fictício); (2) teste de propriedades que compara o corpo e os cabeçalhos das duas respostas; (3) uma medição manual nos testes da fase Build and Test, com 200 chamadas de cada tipo contra o Cognito, aceitando diferença de mediana abaixo de 50 ms.
B) Só os níveis 1 e 2.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Os dois primeiros níveis dão repetibilidade e o terceiro confirma com o Cognito real, que é onde o risco existe.
[Answer]: A (resposta no chat: "aprovado", lido como seguir as recomendações)
## Decisões que tomei sem perguntar
Se alguma não servir, diga qual e eu mudo antes de seguir.
1. **Carga esperada:** o workshop tem poucas dezenas de pessoas. O desenho aguenta pico de 20 logins por segundo com 2 a 4 tasks. O limite por IP (20 por minuto) já derruba varreduras bem antes disso.
2. **Bloqueio no PostgreSQL**, como o limitador de taxa da U2. Sem Redis nem outro armazenamento novo.
3. **Sem dependência nova** no backend nem no app. O SDK do Cognito já existente traz as operações necessárias, e o mock de identidade ganha rotação e família em memória.
4. **Segurança:** a rota de login e a de renovação são públicas, com o motivo documentado e limite de taxa. Os logs não levam CPF, senha, tokens nem a chave do bloqueio. O token de renovação nunca vai para log nem para métrica. A mensagem de erro e o tempo não distinguem CPF com e sem conta.
5. **Alarmes** (limiares no NFR Design): `LoginFailed` (taxa), `LoginLocked` (bloqueios em pouco tempo), `RefreshReuseDetected` (qualquer ocorrência) e `LogoutRevokeFailed` (taxa).
6. **LGPD:** `login_lockouts` guarda só HMAC do CPF, contadores e datas, sem prazo além de 24 h de inatividade. `refresh_token_families` (se a Question 3 for A) guarda só hash de token e datas, com 7 dias de retenção.
7. **Usabilidade e acessibilidade:** mensagens em pt-BR por `code`, campos com rótulo e `accessibilityRole="alert"` nas mensagens, alvo de toque mínimo de 44 pontos, e horário do bloqueio no fuso do aparelho. A tela de login funciona com leitor de tela e com o gerenciador de senhas do sistema.
8. **Testes:** unitários, de casos de uso e de propriedades (PBT-02, PBT-03, PBT-04, PBT-05 e PBT-06) para a escada do bloqueio, a reserva e a devolução da tentativa, a rotação e o reuso do refresh token, e o primeiro nome. Integração com PostgreSQL para a concorrência do bloqueio e a limpeza. Cobertura mínima de 80%, como nas outras unidades.
9. **Cognito (U1b):** o app client precisa de `RefreshTokenRotation` ligado (tolerância de 10 s), do fluxo `REFRESH_TOKEN_AUTH` desligado e do refresh token com validade de 7 dias. Isso entra na lista de pendências da U1b.
## Plano de execução do NFR Requirements
- [x] Coletar as respostas e resolver ambiguidades
- [x] Gerar `aidlc-docs/construction/u4-acesso/nfr-requirements/nfr-requirements.md`
- [x] Gerar `aidlc-docs/construction/u4-acesso/nfr-requirements/tech-stack-decisions.md`
- [ ] Apresentar a conclusão e aguardar a aprovação
