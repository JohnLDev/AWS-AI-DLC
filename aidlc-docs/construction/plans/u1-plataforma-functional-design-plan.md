# Functional Design Plan: U1 Plataforma

A U1 não tem histórias de usuário, mas tem regras que todas as fatias vão seguir:
- formato de erro
- ambientes e sinalizadores
- trava de mock em produção
- ciclo de vida dos eventos do outbox
- execução única das rotinas
- health checks
- validação compartilhada de CPF e idade
- comportamento base do app (cliente HTTP e armazenamento seguro)

Este plano trata só dessas regras. Limites técnicos como lease de trava, pool de conexões e timeouts ficam para o NFR Design.

## Perguntas

## Question 1
Quais ambientes existem, e como um ambiente é marcado como produção para a trava de mock (NFR-SEC-12)?

A) Três ambientes: `local`, `workshop` e `production`. A variável `APP_ENV` define o ambiente. Em `production`, qualquer mock ligado impede o processo de iniciar.

B) Dois ambientes: `local` e `workshop`. Não há produção agora, mas a trava já existe para quando o ambiente `production` for criado.

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 2
O que a resposta de erro (RFC 9457) deve conter além de `type`, `title`, `status` e `detail`?

A) Também `instance`, com o ID de correlação da requisição, e um campo `code` estável para o app tratar cada erro (por exemplo `CPF_ALREADY_REGISTERED`, `LOCKED`)

B) Só os quatro campos padrão. O app trata os erros pelo `status` HTTP.

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question 3
O health check profundo (`/health/deep`) verifica quais dependências? Se o ALB usar um check que depende da Didit, uma queda da Didit faria o ALB derrubar tasks saudáveis.

A) O ALB usa só o `/health` simples (processo no ar). O `/health/deep` verifica só o PostgreSQL e serve para monitoramento e alarmes. Didit, Cognito e Expo ficam de fora e são acompanhados pelos circuit breakers.

B) O `/health/deep` verifica PostgreSQL, Cognito e Didit, e é usado pelo ALB.

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question 4
Como funciona o ciclo de vida de um evento do outbox?

A) Os estados são `PENDENTE`, `ENTREGUE` e `FALHOU`. A entrega é tentada de novo com espera crescente (backoff) até um limite [valor no NFR Design]. Ao atingir o limite, o evento vai para `FALHOU` e gera alarme. Eventos entregues são apagados depois de um prazo [valor no NFR Design].

B) Igual à opção A, mas os eventos entregues nunca são apagados e servem como registro.

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 5
Como validar CPF e idade no pacote compartilhado?

A) O CPF é aceito com ou sem máscara e guardado só com os 11 dígitos. São rejeitados os dígitos verificadores errados e todos os dígitos iguais. A idade é calculada pela data de hoje no fuso `America/Sao_Paulo`, e quem completa 18 anos hoje é aceito.

B) Igual à opção A, mas a idade é calculada em UTC.

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question 6
Como o cliente HTTP do app trata a sessão quando recebe 401?

A) Tenta renovar o access token uma vez com o refresh token e repete a chamada. Se a renovação falhar, apaga os tokens e leva para o login. Chamadas simultâneas esperam a mesma renovação, sem disparar várias.

B) Leva direto para o login, sem tentar renovar.

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Etapas de execução

- [x] 1. Ler `unit-of-work.md`, `components.md` (P1 a P7, M5, M6, M10) e `requirements.md`
- [x] 2. Gerar `aidlc-docs/construction/u1-plataforma/functional-design/domain-entities.md`: evento do outbox, execução de rotina, configuração de ambiente, erro de API
- [x] 3. Gerar `business-rules.md`: ambientes e trava de mock, formato de erro, health checks, outbox, execução única das rotinas, validação de CPF e idade
- [x] 4. Gerar `business-logic-model.md`: fluxo de inicialização (config, trava, conexões), fluxo de requisição (correlação, validação, erro), fluxo do outbox e das rotinas
- [x] 5. Gerar `frontend-components.md`: shell do app, cliente HTTP, armazenamento seguro, provedor do TanStack Query e telas de erro genéricas
- [x] 6. Identificar propriedades testáveis por PBT (PBT-01): validação de CPF, cálculo de idade, transições do outbox, mapeamento de erro
- [x] 7. Avaliar a conformidade das extensões (Security, Resiliency, PBT)
