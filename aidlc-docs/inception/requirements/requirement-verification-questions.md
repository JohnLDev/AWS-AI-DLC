# Requirements Clarification Questions

O `vision.md` e o `tech-env.md` já cobrem o contexto geral. As perguntas abaixo tratam só do que ainda está ambíguo. Preencha a letra depois de cada `[Answer]:`.

## Question 1
Como o backend recebe o resultado da validação de identidade da Didit?

A) Webhook da Didit chamando o backend

B) O app avisa o backend ao terminar o SDK, e o backend consulta a API da Didit

C) Os dois: webhook como fonte principal e consulta como reserva

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question 2
Como a pessoa fica sabendo do resultado quando a conta está "em análise"?

A) O app consulta o status periodicamente (polling) enquanto está aberto

B) Notificação push

C) E-mail

D) Fora do escopo do workshop: a tela só mostra o status na próxima vez que a pessoa abrir o app

X) Other (please describe after [Answer]: tag below)

[Answer]:B

## Question 3
Como o código de confirmação do celular será enviado?

A) SMS pelo Amazon SNS

B) Fluxo de verificação do próprio Cognito

C) Simulado no workshop (código fixo ou log), sem envio real

X) Other (please describe after [Answer]: tag below)

[Answer]: C

## Question 4
O e-mail informado no cadastro precisa ser confirmado?

A) Sim, com código ou link

B) Não, só é coletado

X) Other (please describe after [Answer]: tag below)

[Answer]: B, Devido a ser um aplicaçao desenvolvida no workshop

## Question 5
De onde vêm o texto e as versões dos Termos de uso e da Política de privacidade?

A) Arquivos versionados no repositório, servidos pelo backend

B) Armazenados no banco de dados

C) Textos de exemplo criados no workshop (conteúdo jurídico real fica para depois)

X) Other (please describe after [Answer]: tag below)

[Answer]: C

## Question 6
Se a pessoa sair do cadastro no meio, o que acontece ao voltar?

A) Recomeça do zero

B) Retoma do último passo concluído

C) Retoma só depois da etapa de dados e senha. A validação de identidade recomeça.

X) Other (please describe after [Answer]: tag below)

[Answer]: C

## Question 7
Qual é o limite de tentativas erradas de login antes do bloqueio, e como a conta é desbloqueada?

A) 5 tentativas, bloqueio temporário (por exemplo 15 minutos), desbloqueio automático

B) 5 tentativas, bloqueio até intervenção manual

C) Usar o padrão do Cognito e decidir os detalhes na fase de projeto

X) Other (please describe after [Answer]: tag below)

[Answer]: 3 tentativas, e para desbloqueio nova liveness

## Question 8
A conta aprovada é só um registro de usuário com status (sem saldo, extrato ou operações bancárias)?

A) Sim, é só o cadastro e o status. A tela inicial é uma tela simples de boas-vindas.

B) Não, a tela inicial mostra dados de conta simulados

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question 9
Como a Didit será simulada nos testes automatizados (a Didit só tem sandbox, e testes de CI não devem depender dela)?

A) Mock do SDK no app e da API no backend nos testes unitários e de integração. O sandbox real só no teste end-to-end.

B) Sempre contra o sandbox da Didit

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question: Security Extensions
Should security extension rules be enforced for this project?

A) Yes — enforce all SECURITY rules as blocking constraints (recommended for production-grade applications)

B) No — skip all SECURITY rules (suitable for PoCs, prototypes, and experimental projects)

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question: Property-Based Testing Extension
Should property-based testing (PBT) rules be enforced for this project?

A) Yes — enforce all PBT rules as blocking constraints (recommended for projects with business logic, data transformations, serialization, or stateful components)

B) Partial — enforce PBT rules only for pure functions and serialization round-trips (suitable for projects with limited algorithmic complexity)

C) No — skip all PBT rules (suitable for simple CRUD applications, UI-only projects, or thin integration layers with no significant business logic)

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question: Resiliency Extensions
Should the resiliency baseline be applied to this project?

**What this extension is.** Enabling it applies a set of **directional, design-time best practices** for building resilient systems, derived from the **AWS Well-Architected Framework (Reliability Pillar)** and resilience-review guidance. It steers requirements, design, and code toward fault tolerance, high availability, observability, and recoverability — covering 15 practice areas across business goals, change management, observability, high availability, disaster recovery, and continuous improvement.

**What this extension is NOT.** Enabling it does **not** make your workload production-ready, nor does it certify or guarantee any availability, RTO, or RPO target. It is a **starting point** that scaffolds good resiliency decisions early — it is not a substitute for a formal **AWS Well-Architected Review** of the built system.

Treat the output as a well-grounded **first draft of your resiliency posture** to build on and validate — not a finished, production-certified result.

A) Yes — apply the resiliency baseline as directional best practices and design-time guidance (recommended for business-critical workloads, as an informed starting point that you can validate and harden before go-live)

B) No — skip the resiliency baseline (suitable for PoCs, prototypes, and experimental projects where rapid iteration matters more than reliability)

X) Other (please describe after [Answer]: tag below)

[Answer]: A
