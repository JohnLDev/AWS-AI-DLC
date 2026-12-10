# Application Design Plan

Base: `requirements.md`, `stories.md`, `tech-env.md` (monólito modular em Express, app Expo, Cognito, Didit, Expo Push).

As regras de negócio detalhadas ficam para o Functional Design. Este plano decide componentes, interfaces e a forma como eles se comunicam.

## Perguntas

## Question 1
Quais módulos o backend deve ter?

A) Seis módulos por domínio:
- `registration`: dados pessoais, endereço, celular
- `consent`: termos, aceites, prova
- `account`: conta, status, histórico, nova tentativa
- `kyc`: sessão Didit, webhook, consulta periódica, mock
- `auth`: login, sessão, bloqueio
- `notification`: token e envio de push

B) Quatro módulos maiores:
- `onboarding`: cadastro e aceites
- `kyc`
- `auth`
- `notification`

Nesta opção, conta e status ficam dentro de `onboarding`.

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question 2
Qual estrutura interna para cada módulo?

A) Camadas simples: router, service e repository, com dependências passadas por um objeto `deps`, como no exemplo do `tech-env.md`.

B) Hexagonal (ports and adapters). O domínio fica puro, sem Express nem banco. As integrações (Didit, Cognito, Expo, PostgreSQL) ficam em adapters atrás de interfaces. Isso facilita os mocks e os testes baseados em propriedades.

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 3
Como os módulos se comunicam quando um evento afeta outro módulo? Por exemplo: o status muda e o push precisa ser enviado.

A) Chamada direta e síncrona à interface pública do outro módulo, dentro da mesma requisição.

B) Eventos em memória no mesmo processo. O `account` publica "status mudou" e o `notification` reage. É simples, mas o evento se perde se a task cair antes do envio.

C) Outbox transacional. A mudança de status e o evento são gravados na mesma transação do banco, e um processo separado entrega o evento. Nenhum evento se perde, e falhas do Expo não afetam o status.

X) Other (please describe after [Answer]: tag below)

[Answer]: C

## Question 4
Onde rodam as rotinas em segundo plano? São elas: a consulta periódica à Didit, a saída do mock de "em análise" e a entrega de eventos, se a resposta 3 for C.

A) No mesmo serviço ECS da API, com uma trava no banco (por exemplo, advisory lock do PostgreSQL) para que só uma task execute cada rotina por vez.

B) Num segundo serviço ECS (worker), com a mesma imagem e outro comando, separado da API. A API e o worker escalam e falham de forma independente.

C) Disparadas pelo Amazon EventBridge Scheduler, que chama um endpoint interno ou inicia uma task ECS a cada intervalo.

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 5
Onde ficam os dados do cadastro antes de a conta existir, ou seja, antes da senha e dos aceites? Quem sai antes da senha recomeça do zero (FR-13).

A) Só no app, em memória. O backend recebe tudo de uma vez na criação da conta (CRED-04). A exceção é o código do celular, que o backend gera e confere à parte. É o que guarda menos dados (LGPD).

B) Num rascunho no backend, com prazo de expiração [definir no Functional Design]. O backend valida cada etapa ao avançar, incluindo o CPF único (CAD-02).

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 6
Como o app gerencia o estado?

A) TanStack Query para os dados do servidor (status, termos) e estado local do React para os formulários do cadastro

B) Zustand para todo o estado do app

C) Redux Toolkit

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Perguntas de acompanhamento

## Question F1
Na resposta 4 você escolheu um worker ECS separado. Duas decisões anteriores não se encaixam direto nele:
- O deploy blue/green troca o tráfego no ALB, mas o worker não recebe tráfego.
- A regra de várias zonas (RESILIENCY-08) pede tasks em pelo menos 2 zonas.

Como tratar o worker?

A) O worker roda com 2 tasks fixas, uma por zona, e as rotinas usam trava no banco para não executar em dobro. O deploy do worker é rolling. A API continua com blue/green e auto scaling de 2 a 4 tasks.

B) O worker roda com 2 tasks e usa o blue/green sem tráfego do ECS, que troca as tasks sem mudar roteamento. A API continua como está.

C) O worker roda com 1 task. Se a zona dele cair, as rotinas atrasam até o ECS subir outra. Isso exige registrar uma exceção à RESILIENCY-08.

X) Other (please describe after [Answer]: tag below)

[Answer]: B (resposta no chat)

## Question F2
Na resposta 5 você escolheu um rascunho no backend. A FR-13 diz que quem sai antes de criar a senha recomeça do zero. Como o app identifica o rascunho?

A) O token do rascunho fica só na memória do app. Se o app for fechado, o rascunho fica inacessível e o cadastro recomeça do zero, como diz a FR-13. O backend apaga rascunhos expirados.

B) O token do rascunho fica no armazenamento seguro do aparelho, e a pessoa retoma o rascunho mesmo antes da senha. Isso muda a FR-13.

X) Other (please describe after [Answer]: tag below)

[Answer]: X: "B porém com a adição da possibilidade de recomeçar o cadastro intencionalmente". O token do rascunho fica no armazenamento seguro, a pessoa retoma no mesmo aparelho até o rascunho expirar, e pode descartar o rascunho e recomeçar quando quiser.

## Etapas de execução

- [x] 1. Analisar `requirements.md` e `stories.md` e confirmar as capacidades de negócio
- [x] 2. Gerar `aidlc-docs/inception/application-design/components.md`: componentes do backend, do app e das integrações, com responsabilidades e interfaces
- [x] 3. Classificar a criticidade de cada componente (Crítica, Alta, Média, Baixa), o impacto da indisponibilidade e as dependências (RESILIENCY-01)
- [x] 4. Isolar a lógica crítica de segurança em módulos dedicados (SECURITY-11)
- [x] 5. Gerar `component-methods.md` com assinaturas e tipos de entrada e saída (as regras ficam para o Functional Design)
- [x] 6. Gerar `services.md` com a orquestração dos fluxos (cadastro, KYC, login, push)
- [x] 7. Gerar `component-dependency.md` com a matriz de dependências, os padrões de comunicação e os fluxos de dados (Mermaid validado, com alternativa em texto)
- [x] 8. Gerar `application-design.md` consolidando os documentos
- [x] 9. Verificar a consistência com as histórias (toda história tem componente responsável) e a conformidade das extensões
