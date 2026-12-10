# Functional Design Plan: U3 KYC e notificação

**Histórias:** KYC-01 a KYC-08, NOT-01 e NOT-02 (`unit-of-work-story-map.md`).

**Módulos e partes:**
- `kyc`, completo, incluindo o mock pelo último dígito do CPF
- `account`: máquina de estados, `applyKycDecision`, histórico, nova tentativa, `getMyAccount` com `nextStep` e o evento no outbox
- `notification`, completo
- worker: `OutboxDispatcher`, `KycReconciliationJob` e `MockReviewResolverJob`
- app: telas de KYC e de status, `didit-adapter` e `push`

**Base:** `requirements.md` (FR-07 a FR-11 e FR-16), `stories.md`, `component-methods.md` (C3, C4 e C6), `technical-validation.md` e as regras da U1 e da U2 (outbox, erros, limites de taxa, histórico imutável, trava de mocks).

**Conferido na documentação da Didit (dezembro de 2026):**
- Os status são textos exatos, com maiúsculas: `Not Started`, `In Progress`, `Approved`, `Declined`, `In Review`, `Resubmitted`, `Awaiting User` (só KYB), `Expired`, `Abandoned` e `Kyc Expired`.
- O objeto `decision` só vem no webhook de `Approved`, `Declined`, `In Review` e `Abandoned`. Nos outros, a decisão se busca em `GET /v3/session/{id}/decision/`.
- O webhook `status.updated` traz `event_id`, `session_id`, `status`, `vendor_data`, `workflow_id` e `environment`. O `vendor_data` é o identificador que o backend informa ao criar a sessão.
- A assinatura `X-Signature-V2` é o HMAC-SHA256 do JSON canônico (chaves ordenadas). Há também `X-Signature` sobre os bytes brutos e os cabeçalhos `-Previous`, usados na troca do segredo.
- Um analista pode mudar o status de uma sessão pela Console da Didit, e isso gera outro webhook.
- A Didit tem cenários de sandbox para testar `Declined` e outros resultados.

As perguntas abaixo fecham o que as histórias deixaram aberto. Cada uma indica a opção que recomendo. No fim, a seção "Decisões que tomei sem perguntar" lista o que vou adotar se você não discordar.

## Perguntas

## Question 1
Como cada status da Didit muda a conta? A Didit tem mais status do que a conta (`Abandoned`, `Expired`, `Resubmitted`, `In Progress`).

A) `Approved` vira `APROVADA`, `Declined` vira `NEGADA` e `In Review` vira `EM_ANALISE`. `Abandoned` e `Expired` não mudam a conta: ela continua `AGUARDANDO_VALIDACAO`, a sessão é encerrada e o app oferece iniciar uma nova validação, sem gastar uma das 3 novas tentativas. `In Progress`, `Not Started`, `Resubmitted`, `Kyc Expired` e qualquer valor desconhecido são ignorados e registrados no log. O workflow da Didit é configurado sem reenvio de etapas.

B) Igual à A, mas `Abandoned` e `Expired` levam a `NEGADA`

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Quem abandona o fluxo não foi reprovado, e `NEGADA` gasta uma das 3 tentativas e abre um prazo de espera.

[Answer]: A

## Question 2
Como o backend liga uma sessão da Didit à conta (KYC-01 e KYC-03)?

A) O backend envia o `vendor_data` com o identificador da conta (um UUID, sem dado pessoal) e guarda a sessão em `kyc_sessions` com o `session_id`. O webhook localiza a sessão pelo `session_id`, e o `vendor_data` precisa bater com a conta da sessão. Se não bater, o webhook é recusado e registrado.

B) Só o `session_id`, sem conferir o `vendor_data`

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A conferência dupla impede que um webhook trocado atinja a conta errada.

[Answer]: A

## Question 3
Como fica o mock de KYC (FR-09)? O requisito diz que o SDK da Didit continua rodando no app e que só a decisão vem do CPF. Mas sem credenciais da Didit, o SDK nem abre.

A) Dois níveis independentes, ambos só em `local` e `workshop`:
- `FLAG_KYC_MOCK=true`: a Didit real (sandbox) roda normalmente, e a decisão que chega por webhook ou consulta é trocada pela do último dígito do CPF, com origem `mock`.
- `ADAPTER_KYC=mock`: sem rede e sem credenciais. A sessão é falsa (`provider: "mock"` na resposta), o app não abre o SDK nativo e vai direto ao aviso de conclusão, e a decisão sai pelo mesmo caminho da consulta periódica. Serve para o desenvolvimento local e para o Appium.

B) Só o `FLAG_KYC_MOCK`. Todo ambiente, inclusive o local e o Appium, precisa de credenciais da Didit.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O Appium e o desenvolvimento local seguem sem depender de serviço externo, e o caminho real continua testável quando houver credenciais.

[Answer]: A, porém eu tenho as credenciais e preciso configura-las de forma segura

## Question 4
Em `ADAPTER_KYC=mock`, quando a decisão aparece?

A) Pela rotina de conciliação, como se o webhook tivesse se perdido: depois do aviso de conclusão do SDK, a rotina roda e aplica a decisão do CPF. O intervalo e o atraso são configuráveis (no ambiente de testes, a cada 30 s e 30 s depois do aviso, como no FR-08), e os testes automáticos usam valores curtos. Os CPFs 8 e 9 ficam 1 minuto em `EM_ANALISE` antes do resultado final, pelo `MockReviewResolverJob`.

B) De forma síncrona, na própria chamada de conclusão do SDK. É mais rápido para testar, mas não passa pelo caminho da conciliação.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Exercita o caminho real da conciliação e do histórico, e os tempos curtos mantêm os testes rápidos.

[Answer]:A

## Question 5
Uma conta `APROVADA` ou `NEGADA` pode mudar por um evento da Didit? Um analista pode corrigir uma decisão na Console, e a Didit manda outro webhook.

A) Não. As transições permitidas são `AGUARDANDO_VALIDACAO` para `EM_ANALISE`, `APROVADA` ou `NEGADA`; `EM_ANALISE` para `APROVADA` ou `NEGADA`; e `NEGADA` para `AGUARDANDO_VALIDACAO` só pela nova tentativa. `APROVADA` é final. Um evento que contrarie isso é recusado, registrado e gera alarme (KYC-07).

B) Aceitar a correção manual da Didit: `NEGADA` para `APROVADA` e `APROVADA` para `NEGADA` vindos de webhook, registrados no histórico.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. É o que as histórias descrevem, e uma mudança de decisão financeira depois de final deve passar por um processo próprio, fora do escopo do workshop.

[Answer]: A

## Question 6
Como se conta o prazo e o limite da nova tentativa (KYC-08, FR-16)?

A) O prazo é de 3 meses de calendário a partir do horário da transição para `NEGADA` mais recente. No workshop, é um número de segundos configurável. O contador de novas tentativas sobe quando a nova tentativa começa (a conta volta a `AGUARDANDO_VALIDACAO`), mesmo que a pessoa não conclua. A negação é definitiva quando a conta está `NEGADA` e as 3 novas tentativas já foram usadas.

B) O prazo é de 90 dias fixos, com o mesmo critério de contagem

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. "3 meses" na regra de negócio é calendário, e contar no início impede abrir tentativas sem consumir o limite.

[Answer]: A

## Question 7
O que acontece quando a pessoa inicia a validação de novo, por exemplo depois de cancelar o SDK (KYC-01 e KYC-02)?

A) Existe uma sessão ativa por conta. Iniciar de novo cria uma sessão nova na Didit e marca a anterior como substituída. Eventos de sessões substituídas são registrados e ignorados.

B) Reaproveita a sessão aberta e devolve o mesmo token, e só cria outra quando a anterior terminou ou expirou

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. É mais simples de raciocinar e não depende de a Didit aceitar a reabertura do mesmo token.

[Answer]: A

## Question 8
Quais sessões a consulta periódica verifica (KYC-04)? O requisito fala só em contas que "terminaram o SDK". Se o app fechar antes de avisar o backend, a conta ficaria sem resultado para sempre.

A) As que têm o aviso de conclusão do SDK, e também as ativas sem o aviso, depois de 15 minutos da criação. O limite de 24 horas conta do aviso, ou da criação quando não houve aviso. Passado o limite, a consulta para e sai um alarme.

B) Só as que têm o aviso de conclusão do SDK

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Cobre o app fechado, que é um caso comum no celular.

[Answer]: a

## Question 9
O que a pessoa vê quando passam 24 horas sem resultado e a consulta desiste?

A) A tela de espera mostra "A validação está demorando" e um botão "Validar de novo". Ele cria uma sessão nova, substitui a anterior e não gasta uma das 3 novas tentativas. Há alarme para a operação investigar.

B) Só o alarme. A pessoa continua na tela de espera até alguém resolver pela operação.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Não deixa a pessoa presa, e a operação ainda é avisada.

[Answer]: A

## Question 10
O NFC do SDK da Didit fica ligado? (pendente no spike)

A) Desligado, no plugin do app e no workflow da Didit. RG e CNH brasileiros normalmente não têm chip, e o iOS mínimo continua 16.4, sem entitlement de NFC.

B) Ligado (padrão do SDK), que eleva o mínimo do iOS para 15 e exige entitlement

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, pelo público de pessoa física brasileira e pela menor complexidade de assinatura.

[Answer]: A

## Question 11
Você já tem uma conta da Didit (sandbox) com API key, segredo do webhook e workflow? Isso define como a U3 é testada. O webhook também precisa de uma URL pública, que só existe depois da U1b (CloudFront).

A) Ainda não, ou não agora. A U3 é construída contra o contrato: os testes geram webhooks assinados pelo algoritmo documentado, e o cliente HTTP é testado contra um servidor simulado. A integração real com o sandbox fica para o E2E-01 a E2E-03 no Build and Test, junto com a U1b.

B) Já tenho. Informo as credenciais depois, e os testes locais com a Didit real usam um túnel para o webhook (ou só a consulta periódica, sem webhook).

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque não bloqueia a U3 e a validação real depende da URL pública da U1b de qualquer forma.

[Answer]:B

## Question 12
Quantos tokens de push cada conta pode ter (NOT-01)?

A) Vários, um por aparelho, até 5. Ao passar de 5, o mais antigo sai. O mesmo token só pode pertencer a uma conta: se outra conta registrar o mesmo token (aparelho compartilhado), ele passa para a conta nova. Um token que o Expo informar como `DeviceNotRegistered` é apagado.

B) Um por conta. O token novo substitui o anterior.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Quem usa dois aparelhos recebe o aviso nos dois, e o token de um aparelho vendido não fica ligado à conta antiga.

[Answer]: B

## Question 13
Em quais mudanças de status o push é enviado (NOT-02, FR-11)?

A) Só quando a conta sai de `EM_ANALISE` para `APROVADA` ou `NEGADA`, como nas histórias.

B) Em toda entrada em `APROVADA` ou `NEGADA`, inclusive direto de `AGUARDANDO_VALIDACAO`. Cobre quem fecha o app esperando o resultado.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, para manter o escopo aprovado. A B é uma extensão pequena, se você preferir.

[Answer]: A

## Question 14
Em que momento o app pede a permissão de notificações (NOT-01)? No iOS, o pedido do sistema aparece uma única vez.

A) Na tela de espera do resultado, logo depois do SDK, com um texto antes: "Quer ser avisado quando o resultado sair?". Se a pessoa negar, o cadastro segue normalmente. Em toda abertura autenticada do app com permissão concedida, o token é registrado de novo, para pegar trocas de token.

B) Na tela `kyc/start`, antes de abrir o SDK

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O motivo do pedido fica claro no momento em que o aviso faz sentido.

[Answer]: B

## Question 15
Como a tela de espera atualiza o status enquanto está aberta (KYC-05)?

A) O app consulta `GET /v1/accounts/me` a cada 5 segundos por até 3 minutos. Depois disso, mostra "Avisaremos você" (se o push estiver permitido) e passa a consultar só quando o app volta ao primeiro plano, quando a pessoa toca no push e na abertura do app.

B) Só consulta na abertura do app e quando a pessoa toca no push

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Com `FLAG_KYC_MOCK` e com a Didit real, o resultado costuma sair em segundos, e a pessoa vê a mudança sem fechar o app.

[Answer]: A

## Question 16
O que o backend guarda do resultado da Didit?

A) Só o status final, o `session_id`, o `event_id` e as datas. Os avisos de recusa (`warnings`) e o objeto `decision` não são guardados nem mostrados. A tela de conta negada usa um texto fixo e orienta procurar o atendimento. É o mínimo da LGPD (NFR-SEC-01).

B) Também os códigos dos avisos de recusa (por exemplo `DOCUMENT_EXPIRED`), sem texto livre e sem imagens, para o suporte orientar a pessoa

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Os motivos ficam na Console da Didit, e o atendimento consulta lá quando precisar.

[Answer]: A

## Decisões que tomei sem perguntar

Se discordar de alguma, avise antes de aprovar o design.

1. **Webhook:**
   - Assinatura: confere `X-Signature-V2` (JSON canônico) e, como alternativa, `X-Signature` sobre os bytes brutos. Aceita também os cabeçalhos `-Previous`, para trocar o segredo sem derrubar o recebimento. O corpo bruto é guardado para essa conferência.
   - Respostas: `401` para assinatura inválida ou `X-Timestamp` fora de 300 segundos, `400` para corpo inválido, `429` no limite de taxa e `200` para evento repetido, sessão desconhecida, sessão substituída, `webhook_type` diferente de `status.updated` e status desconhecido (a Didit para de repetir). Erro interno devolve `500`, para a Didit repetir.
   - Idempotência: pelo `event_id` em uma tabela de eventos processados. Webhook e consulta periódica que trazem o mesmo resultado geram uma só transição.
2. **Decisão da consulta periódica:** vem de `GET /v3/session/{id}/decision/`, com a mesma tabela de status da pergunta 1.
3. **`NextStep`:** o tipo ganha `DECLINED_CAN_RETRY` (negada, prazo vencido e tentativas sobrando), além dos já desenhados. `AGUARDANDO_VALIDACAO` com sessão iniciada e sem aviso de conclusão volta a `START_KYC` (FR-13: a validação interrompida recomeça do início).
4. **Limites de taxa (por conta, por hora):** 5 inícios de sessão, 20 avisos de conclusão do SDK, 20 registros de token de push e 5 pedidos de nova tentativa. O webhook aceita 600 por minuto por origem, e as assinaturas inválidas disparam alarme. Todos configuráveis.
5. **Push:** texto fixo "Há uma atualização no seu cadastro", sem dados pessoais (NFR-SEC-14). Usa só o ticket imediato do Expo: `DeviceNotRegistered` apaga o token, e outros erros usam a retentativa do outbox da U1. Não há consulta de recibos. A falha do push nunca desfaz a mudança de status.
6. **Outbox:** o evento `AccountStatusChanged` é gravado na mesma transação da mudança de status e dispara o push pelo `OutboxDispatcher` da U1.
7. **Rotinas do worker (chaves de trava 2004 e seguintes):** `KycReconciliationJob` e `MockReviewResolverJob`, com intervalos e atrasos configuráveis por ambiente.
8. **Autorização:** a conta sempre vem do token, nunca do corpo. Pedir dado de outra conta devolve `403` ou `404` sem revelar nada (IDOR).
9. **Telas de status:** `AGUARDANDO_VALIDACAO` (validar identidade), espera do resultado, `EM_ANALISE`, `APROVADA` (boas-vindas provisória até a U4), `NEGADA` com data da próxima tentativa, `NEGADA` com nova tentativa liberada e `NEGADA` definitiva com orientação de atendimento.

## Passos do plano

- [x] Step 1: analisar a unidade, as histórias, os métodos já desenhados e a documentação da Didit
- [x] Step 2: gerar as perguntas e as decisões assumidas
- [x] Step 3: coletar as respostas e resolver ambiguidades (esclarecimentos: 1 B, 2 A, 3 A)
- [x] Step 4: gerar `business-logic-model.md` (fluxos de sessão, webhook, conciliação, mock, nova tentativa e push)
- [x] Step 5: gerar `business-rules.md` (transições, prazos, limites, validações e erros)
- [x] Step 6: gerar `domain-entities.md` (sessões, eventos processados, tokens de push, alterações em `accounts` e no histórico)
- [x] Step 7: gerar `frontend-components.md` (telas de KYC, espera e status, `didit-adapter` e `push`)
- [x] Step 8: apresentar a mensagem de conclusão (aguardando a aprovação)
