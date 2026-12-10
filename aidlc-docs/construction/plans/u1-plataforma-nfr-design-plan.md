# NFR Design Plan: U1 Plataforma

Base: `u1-plataforma/nfr-requirements/` e `u1-plataforma/functional-design/`. Este plano fecha os valores marcados como "[valor no NFR Design]" e os padrões da plataforma. Cada pergunta indica a opção que recomendo.

## Perguntas

## Question 1
Qual é a política de novas tentativas do outbox?

A) Lotes de 20 eventos. Busca a cada 1 s quando há eventos e a cada 5 s quando a fila está vazia. Espera exponencial começando em 5 s e dobrando a cada tentativa, com variação aleatória (jitter), até 10 tentativas, cerca de 85 minutos no total. Depois disso, o evento vai para `FALHOU` com alarme.

B) Os mesmos lotes, com até 5 tentativas, cerca de 2,5 minutos no total.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Cobre uma queda do Expo de mais de 1 hora sem perder o push e mantém o atraso normal abaixo de 30 s (U1-NFR-DES-05).

[Answer]: A

## Question 2
Como funciona a trava das rotinas do worker (R6)?

A) Advisory lock do PostgreSQL (`pg_try_advisory_lock`) numa conexão dedicada por rotina. Se a task cair, a conexão fecha e a trava é liberada na hora. Cada rotina tem timeout total que encerra a execução e libera a trava.

B) Tabela de lease com prazo de expiração, renovada durante a execução. Se a task cair, a trava só é liberada quando o prazo vence.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque libera a trava sozinha quando a task cai (R6.3), sem tabela extra.

[Answer]: A

## Question 3
Quais timeouts e qual circuit breaker usar?

A) Timeouts:
- Didit: 5 s
- Cognito: 3 s
- Expo: 5 s
- consultas ao PostgreSQL (`statement_timeout`): 2 s
- consulta do `/health/deep`: 500 ms

Circuit breaker da Didit: abre depois de 5 falhas seguidas e testa de novo depois de 30 s. Cognito e Expo têm até 2 novas tentativas com espera crescente, só para erros temporários.

B) Timeouts maiores (Didit 10 s, Cognito 5 s) e circuit breaker abrindo depois de 10 falhas.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Mantém o p99 abaixo de 2 s nas rotas que não esperam a Didit e falha rápido quando ela cai.

[Answer]: B

## Question 4
Quais gatilhos de auto scaling usar na API (2 a 4 tasks)?

A) Target tracking em CPU a 60% e em requisições por task no ALB a 100 por minuto [ajustar com dados], com 60 s para subir e 300 s para descer

B) Só CPU a 70%

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A Didit e o Cognito deixam a API esperando sem gastar CPU, então a métrica de requisições pega carga que a CPU não mostra.

[Answer]: A

## Question 5
Como funciona o blue/green da API?

A) Bake time de 10 minutos, com rollback automático se um alarme do CloudWatch disparar nesse período (5xx da versão nova acima do limite ou `/health` falhando)

B) Igual à A, mais um hook Lambda que roda um smoke test no listener de teste antes da troca do tráfego. É mais seguro e leva mais tempo para construir.

C) Bake time de 10 minutos, sem alarme nem hook. O rollback é manual.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A no workshop. O hook da opção B pode entrar depois.

[Answer]: A

## Question 6
Quais limites de entrada e de taxa usar?

A) Corpo das requisições limitado a 100 KB. No WAF, limite de 300 requisições a cada 5 minutos por IP, mais as regras gerenciadas da AWS (Core Rule Set e Known Bad Inputs). Os limites por CPF e por celular são definidos no Functional Design da U2 e da U4.

B) Corpo limitado a 1 MB e WAF com 1.000 requisições a cada 5 minutos por IP

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Nenhuma rota recebe arquivos, porque as imagens vão direto para a Didit, e 300 por IP cobre o uso normal com folga.

[Answer]: A

## Question 7
Quando o Trivy deve falhar o build?

A) Falha em vulnerabilidade CRITICAL ou HIGH que já tenha correção disponível. As sem correção geram aviso e ficam registradas numa lista de exceções revisada.

B) Falha em qualquer CRITICAL ou HIGH, com ou sem correção

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A opção B pode travar o pipeline por falhas que o time não tem como corrigir.

[Answer]: A

## Question 8
Qual é o tamanho do pool de conexões com o PostgreSQL?

A) Até 10 conexões por task da API e 5 por task do worker, mais 1 conexão dedicada por rotina com trava. Com o máximo de tasks, isso soma cerca de 58 conexões, um valor que a instância do RDS precisa comportar (definido no Infrastructure Design).

B) Até 20 conexões por task da API

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, que é suficiente para menos de 10 requisições por segundo.

[Answer]: A

## Question 9
Para onde vão os alarmes, considerando o processo de incidentes proposto (RESILIENCY-15)?

A) Tópico SNS com e-mail para o time

B) Canal no Slack ou no Microsoft Teams pelo Amazon Q Developer in chat applications (antigo AWS Chatbot), mais e-mail

C) PagerDuty ou ferramenta de plantão da Luby (informe qual)

X) Other (please describe after [Answer]: tag below)

**Recomendação:** B, porque o time vê os alarmes onde já conversa. Se a Luby usar outra ferramenta, a opção C vale mais.

[Answer]: A

## Pergunta de acompanhamento

## Question F1
Na pergunta 3 você escolheu a opção B, que define só a Didit (10 s), o Cognito (5 s) e o circuit breaker (abre depois de 10 falhas). Os demais valores ficam como na opção A?
- Expo: 5 s
- consultas ao PostgreSQL: 2 s
- `/health/deep`: 500 ms
- circuit breaker: novo teste depois de 30 s
- Cognito e Expo: até 2 novas tentativas para erros temporários

A) Sim, o restante fica como na opção A

X) Other (please describe after [Answer]: tag below)

[Answer]: A: "sim" (resposta no chat)

## Etapas de execução

- [x] 1. Ler os NFR requirements e o functional design da U1
- [x] 2. Gerar `aidlc-docs/construction/u1-plataforma/nfr-design/nfr-design-patterns.md` com os padrões de resiliência, escalabilidade, desempenho e segurança e os valores escolhidos
- [x] 3. Gerar `logical-components.md` com os componentes lógicos (pool, travas, outbox, circuit breakers, WAF, alarmes) e como se integram
- [x] 4. Propor o processo leve de gestão de mudanças (RESILIENCY-03) e o de resposta a incidentes com análise pós-incidente (RESILIENCY-15)
- [x] 5. Documentar os runbooks de failover e rollback (RESILIENCY-13) e os cenários de teste de resiliência para a fase de Operations (RESILIENCY-14, NFR-RES-10)
- [x] 6. Avaliar a conformidade das extensões
