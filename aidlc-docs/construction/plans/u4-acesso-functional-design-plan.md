# Functional Design Plan: U4 Acesso
**Histórias:** AUT-01 a AUT-06 (`unit-of-work-story-map.md`).
**Módulos e partes:**
- `auth`: login por CPF e senha, bloqueio progressivo, renovação do refresh token e logout
- `account`: a leitura da tela inicial (só conta aprovada)
- app: tela de login, mensagem de bloqueio, tela inicial, botão "Sair" e a navegação pelo `nextStep` depois do login
**Base:** `requirements.md` (FR-12 a FR-15 e NFR-SEC-06, 09, 10 e 11), `stories.md`, `component-methods.md` (C5), e o que a U1, a U2 e a U3 já entregam:
- o `IdentityProvider` tem `createUser`, `deleteUser`, `authenticate` e `verifyAccessToken`. O usuário do Cognito usa o `account_id` como nome, então o login por CPF precisa achar o `account_id` antes de autenticar. Faltam `refresh` e `revoke`.
- o cliente HTTP do app já renova uma vez em `401` (`/v1/auth/sessions/refresh`), apaga os tokens se a renovação falha e leva ao login.
- `GET /v1/accounts/me` e o `nextStep` da U3 já decidem a tela de cada status, inclusive a retomada (`START_KYC`).
- o limitador de taxa em PostgreSQL, o formato de erro `problem+json` com `code` e `retryAt`, o log com redação de `password`, `cpf` e tokens, e `PUT/DELETE /v1/push-tokens/current`.
As perguntas abaixo fecham o que as histórias deixaram aberto. Cada uma indica a opção que recomendo. No fim, a seção "Decisões que tomei sem perguntar" lista o que vou adotar se você não discordar.
## Perguntas
## Question 1
O nível do bloqueio só zera com um login bem-sucedido (FR-14). Quem erra de propósito a senha de outra pessoa pode manter o CPF dela no nível 9 (24 h) para sempre, tentando de novo a cada 24 h.
A) O nível volta a zero depois de 24 horas seguidas sem nenhuma tentativa errada, além do reset por login bem-sucedido. O teto de 24 h de bloqueio continua valendo.
B) Só o login bem-sucedido zera o nível, como está escrito no FR-14.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Limita o estrago do bloqueio proposital (NFR-SEC-09) sem enfraquecer o bloqueio: o atacante teria de ficar 24 h parado para ver o nível cair.
[Answer]: A
## Question 2
Como o app e a API tratam o login durante um bloqueio (AUT-05)?
A) A API responde `429` com `code: LOGIN_LOCKED` e `retryAt` (ISO 8601, UTC). A tentativa não chega ao Cognito e não conta como erro. O app mostra "Muitas tentativas. Tente de novo a partir de HH:MM" no fuso do aparelho (com a data, se não for hoje). A mesma resposta vale para CPF sem conta.
B) Igual à A, mas com `423 Locked`.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. O `429` com `retryAt` é o padrão que a U2 já usa no limite de taxa, e o app já sabe tratá-lo.
[Answer]: A
## Question 3
CPF sem conta não pode ser distinguido de senha errada (AUT-01), nem pela resposta nem pelo tempo. No Cognito, um usuário que não existe responde mais rápido que uma senha errada.
A) Para CPF sem conta, o backend autentica um usuário fictício fixo no Cognito (que sempre falha), para que o número de chamadas e o tempo sejam do mesmo tamanho. O mock faz o mesmo cálculo (scrypt) com um hash fictício. O bloqueio progressivo vale igual para CPF com e sem conta.
B) Só a mesma mensagem, sem equalizar o tempo.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. A história pede explicitamente que o tempo não revele se o CPF existe.
[Answer]: A
## Question 4
Limites de taxa do login, além do bloqueio por CPF (NFR-SEC-09 e SECURITY-11). O bloqueio protege cada CPF, mas um atacante pode testar muitos CPFs de um mesmo IP.
A) Por IP: 20 tentativas por minuto e 100 CPFs distintos por hora. Por CPF: o próprio bloqueio. Estouro devolve `429 RATE_LIMITED` com `retryAt`. Os valores são configuráveis por variável de ambiente.
B) Só o bloqueio por CPF, sem limite por IP.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Sem o limite por IP, a varredura de CPFs não é contida e o alarme de falhas (SECURITY-14) só enxerga o problema depois.
[Answer]: A
## Question 5
O que acontece quando um refresh token já substituído é usado de novo (AUT-02)? Isso indica que ele vazou.
A) A renovação é recusada (`401`) e todos os refresh tokens daquela sessão de login são revogados, então quem tem o token novo também precisa entrar de novo com CPF e senha. O evento vai para o log e para uma métrica de alarme.
B) Só a renovação com o token antigo é recusada, e a sessão atual continua.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. É o comportamento recomendado para rotação de refresh token: a pessoa legítima perde a sessão, mas quem roubou o token também perde.
[Answer]: A
## Question 6
O que a resposta do login devolve?
A) Só os tokens (`accessToken`, `refreshToken`, `accessExpiresIn`). O app grava a sessão e a rota inicial consulta `GET /v1/accounts/me`, que já devolve o `nextStep` (inclusive a retomada). Há uma só fonte de verdade para o destino.
B) Os tokens e o `nextStep`, como está no `component-methods.md`.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. O `nextStep` já é calculado em `/v1/accounts/me` e repeti-lo no login duplica a regra.
[Answer]: A
## Question 7
O logout falha quando o aparelho está sem rede (AUT-03).
A) O app apaga os tokens e o token de push do aparelho sempre, e tenta revogar no servidor uma vez. Se a revogação falhar, a pessoa vai para o login do mesmo jeito, sem erro na tela, e o refresh token expira sozinho em até 7 dias. O app registra a falha só em log local sem dados pessoais.
B) O logout só termina depois que o servidor confirmar a revogação. Sem rede, a pessoa continua conectada e vê um erro.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Quem toca em "Sair" espera sair. A janela com o refresh token vivo é de no máximo 7 dias, e o aparelho já apagou o token.
[Answer]: A
## Question 8
Como a tela inicial pega o primeiro nome (AUT-06)? O `GET /v1/accounts/me` da U3 não devolve dados pessoais, de propósito.
A) Um endpoint próprio, `GET /v1/home` (JWT), que só responde para conta `APROVADA` com `{ firstName }` (a primeira palavra do nome completo). Para outro status responde `403` com `code: ACCOUNT_NOT_APPROVED`. É o que atende ao cenário "chamo diretamente a API da tela inicial".
B) Incluir `firstName` em `GET /v1/accounts/me` para qualquer status.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Mantém o nome pessoal fora das telas de status e dá ao backend uma rota que recusa contas não aprovadas.
[Answer]: A
## Question 9
Onde fica o botão "Sair"?
A) Em todas as telas da pessoa conectada: início do KYC, espera, em análise, negada e tela inicial. Um componente só, no canto superior da tela.
B) Só na tela inicial.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. Quem foi negada ou está em análise também precisa poder sair, por exemplo para entrar com outra conta.
[Answer]: A
## Question 10
O app guarda o CPF digitado no login para preencher da próxima vez?
A) Não. O CPF nunca fica no aparelho depois do login (a pessoa digita de novo). Exceção: quando a pessoa chega ao login pelo botão "Entrar" da tela de CPF já cadastrado da U2, o CPF já digitado vem preenchido, só em memória.
B) Sim, em armazenamento seguro, para facilitar a próxima entrada.
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A. O CPF é dado pessoal, e guardá-lo não é necessário para o escopo.
[Answer]: A
## Question 11
"Esqueci a senha" e troca de senha estão fora das histórias AUT-01 a AUT-06 e do escopo do requisito. Confirma?
A) Fora do escopo. A tela de login não mostra "Esqueci a senha".
B) Incluir um aviso fixo "Esqueceu a senha? Procure o atendimento".
X) Other (please describe after [Answer]: tag below)
**Recomendação:** A, para não prometer uma função que não existe.
[Answer]: A
## Decisões que tomei sem perguntar
Se alguma não servir, diga qual e eu mudo antes de seguir.
1. **Bloqueio por CPF com o CPF protegido.** A tabela `login_lockouts` usa como chave o HMAC-SHA256 do CPF com o pepper de limite de taxa (nunca o CPF). Colunas: falhas seguidas, nível, bloqueado até e última falha.
2. **A tentativa é contada antes de ir ao Cognito.** O backend reserva a tentativa na mesma operação atômica que confere o bloqueio. Assim, 10 tentativas paralelas nunca passam de 3 chamadas ao Cognito por janela. Login correto devolve a tentativa e zera falhas e nível. Funciona igual com 2 a 4 tasks.
3. **Escada do bloqueio:** nível 1 a 9 = 15 min, 30 min, 1 h, 2 h, 4 h, 8 h, 16 h, 24 h e 24 h. A cada 3 erros seguidos o nível sobe e o bloqueio começa. As falhas seguidas voltam a zero ao começar o bloqueio. Tentativa durante o bloqueio não conta.
4. **Bloqueio não derruba sessão aberta.** A renovação do refresh token não consulta o bloqueio (FR-12 e AUT-05).
5. **Mensagens:** erro de credencial é sempre `INVALID_CREDENTIALS` ("CPF ou senha inválidos"), com `401`. CPF mal formatado é validado no app e na API (`400`).
6. **Mais de um aparelho:** permitido. Cada login gera um refresh token independente, e o logout revoga só o do aparelho.
7. **Rascunho sem conta:** quem tenta entrar com o CPF de um rascunho (sem conta criada) recebe `INVALID_CREDENTIALS`. O app não mistura rascunho e login.
8. **Retomada (AUT-04):** não precisa de código novo no backend. Conta `AGUARDANDO_VALIDACAO` cai em `START_KYC`, e a sessão interrompida do SDK é substituída por uma nova (regra da U3, R-SES-01). Os dados, o endereço, o celular e os aceites já estão na conta.
9. **Logout também chama `DELETE /v1/push-tokens/current`** antes de revogar, para o aparelho não receber o push da conta anterior (R-PSH-04 da U3).
10. **Alarmes (SECURITY-14):** métricas de falhas de login, de bloqueios e de reuso de refresh token, com os limiares definidos no NFR Design.
## Plano de execução do Functional Design
- [x] Coletar as respostas e resolver ambiguidades (todas A, "siga as recomendações")
- [x] Gerar `aidlc-docs/construction/u4-acesso/functional-design/business-logic-model.md` (fluxos, endpoints, contratos e erros)
- [x] Gerar `business-rules.md` (bloqueio, sessão, logout, tela inicial, limites)
- [x] Gerar `domain-entities.md` (`login_lockouts`, tokens, contratos)
- [x] Gerar `frontend-components.md` (login, bloqueio, tela inicial, "Sair", navegação)
- [ ] Apresentar a conclusão e aguardar a aprovação
