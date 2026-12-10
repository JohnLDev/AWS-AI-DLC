# NFR Design Plan: U2 Cadastro e credenciais

A U2 reaproveita os padrões da U1: outbox, travas das rotinas, cockatiel, health checks, alarmes por SNS e blue/green. Este plano trata só dos padrões novos. Cada pergunta indica a opção que recomendo.

## Perguntas

## Question 1
Como o backend descobre o IP real da pessoa para os limites por IP? Na AWS, a requisição passa pelo CloudFront e pelo ALB antes de chegar à task, e cada um acrescenta um IP ao `X-Forwarded-For`. Se o backend confiar no IP errado, um atacante consegue inventar o próprio IP e escapar do limite.

A) Número de proxies confiáveis configurável (`TRUST_PROXY_HOPS`): 0 no `local` e 2 na AWS (CloudFront e ALB). O Express lê o IP nessa posição do `X-Forwarded-For`, ignorando o que o cliente colocar antes. O ALB só aceita tráfego do CloudFront (U1b), então ninguém fala direto com ele.

B) Usar o cabeçalho `CloudFront-Viewer-Address`, que o CloudFront preenche e o cliente não consegue forjar, configurado na política de cabeçalhos de origem. No `local`, usar o IP da conexão.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** B. O valor vem do próprio CloudFront, sem depender da contagem de saltos. A opção A fica como alternativa se a política de cabeçalhos não for configurada na U1b.

[Answer]: B (recomendação; resposta no chat: "aceitar as recomendações")

## Question 2
Como garantir que não fique usuário órfão no Cognito? Isso acontece quando a transação falha, a compensação também falha, ou a task cai entre criar o usuário no Cognito e gravar a conta.

A) Registrar a intenção antes de chamar o Cognito. Uma linha `identity_intents (accountId, createdAt)` é gravada antes da criação do usuário e apagada na mesma transação que grava a conta. Uma rotina do worker (`IdentityReconcileJob`, a cada 5 min) apaga do Cognito os usuários das intenções com mais de 15 minutos e depois apaga a intenção. O alarme `IDENTITY_ORPHANED` só dispara se essa limpeza falhar.

B) Só a compensação imediata, com log, alarme e o runbook manual

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque cobre também a queda da task, que a compensação imediata não cobre.

[Answer]: A (recomendação; resposta no chat: "aceitar as recomendações")

## Question 3
A Pwned Passwords tem timeout de 2 s, e se falhar o cadastro segue. Se ela ficar fora do ar, toda checagem de senha espera 2 s à toa. Como evitar isso?

A) Circuit breaker: abre depois de 5 falhas seguidas e tenta de novo depois de 60 s. Com o breaker aberto, a checagem é pulada na hora, o evento `PWNED_CHECK_UNAVAILABLE` é registrado e um alarme dispara se ele ficar aberto por mais de 10 minutos.

B) Só o timeout de 2 s

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque mantém o p95 da criação da conta abaixo de 3 s mesmo com a API fora do ar. testar se o tempo de resposta é suficiente para o pwned passwords

[Answer]: A (recomendação; resposta no chat: "aceitar as recomendações")

## Question 4
Quais alarmes da U2 criar, e com quais limites iniciais?

A) Os alarmes abaixo, todos enviados ao SNS por e-mail, como na U1. Os limites são iniciais e devem ser ajustados com o uso.
- **Enumeração de CPF:** mais de 50 bloqueios do limite R-RL-02 em 1 hora (SEV3)
- **Criação de conta com erro:** mais de 10% de 5xx em `POST /v1/accounts` em 15 minutos (SEV2)
- **Usuário órfão:** qualquer `IDENTITY_ORPHANED` (SEV2)
- **Pwned Passwords:** breaker aberto há mais de 10 minutos (SEV3)
- **Força bruta no código do celular:** mais de 20 `TOO_MANY_ATTEMPTS` em 1 hora (SEV3)
- **Limpeza de rascunhos parada:** `DraftCleanupJob` sem sucesso por 3 horas (SEV3, porque afeta a LGPD)

B) Só os alarmes de erro 5xx e de usuário órfão

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque cobre os casos de abuso que as histórias exigem (SECURITY-11 e SECURITY-14) e a limpeza que a LGPD exige.

[Answer]: A (recomendação; resposta no chat: "aceitar as recomendações")

## Question 5
Como o banco garante a imutabilidade dos aceites, dos documentos e do histórico?

A) Gatilho `BEFORE UPDATE OR DELETE` por linha, que recusa a operação, mais um gatilho `BEFORE TRUNCATE` por comando. Na U1b, a role da aplicação recebe só `SELECT` e `INSERT` nessas tabelas, e as migrações rodam com outra role. A role da aplicação também não é dona das tabelas, porque o dono poderia desligar os gatilhos.

B) Só o gatilho de linha

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O gatilho de linha não bloqueia o `TRUNCATE`, e sem a separação de roles a aplicação poderia desligar os gatilhos.

[Answer]: A (recomendação; resposta no chat: "aceitar as recomendações")

## Etapas de execução

- [x] 1. Ler os NFR requirements e o functional design da U2 e os padrões da U1
- [x] 2. Gerar `aidlc-docs/construction/u2-cadastro/nfr-design/nfr-design-patterns.md` com IP do cliente, limites de taxa, intenção de identidade, breaker da Pwned Passwords, imutabilidade, rotinas novas e alarmes
- [x] 3. Gerar `logical-components.md` com os componentes novos e a integração deles com os da U1
- [x] 4. Atualizar os runbooks e os cenários de teste de resiliência com os itens da U2
- [x] 5. Avaliar a conformidade das extensões
