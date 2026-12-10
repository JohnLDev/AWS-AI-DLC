# Componentes lógicos: U3 KYC e notificação

Os componentes LC-01 a LC-13 da U1 e LC-U2-01 a LC-U2-10 da U2 continuam valendo. Abaixo estão só os componentes novos.

| ID | Componente | Onde roda | Função | Integra com |
|---|---|---|---|---|
| LC-U3-01 | Rota de corpo bruto (`rawBodyRoutes`) | Fábrica do app HTTP (U1) | Monta o `express.raw` com limite próprio só no caminho do webhook, antes do `express.json` | Rota do webhook |
| LC-U3-02 | Verificador do webhook | Função pura no módulo `kyc` | Confere o `X-Timestamp`, as assinaturas V2 e bruta (e as `-Previous`) em tempo constante e valida o envelope | `DIDIT_WEBHOOK_SECRET`, LC-U3-09 |
| LC-U3-03 | Serviço de decisão (`KycDecisionService`) | `kyc` e `account` | Aplica a decisão (troca pelo mock, evento processado, máquina de estados, histórico, sessão e outbox) numa transação | RDS, LC-U3-10, outbox (U1) |
| LC-U3-04 | Máquina de estados da conta | Domínio do `account` | Tabela de transições, `nextStep` e prazo da nova tentativa. Funções puras, alvo dos testes de propriedades | LC-U3-03 |
| LC-U3-05 | Adapter `KycProvider` da Didit | `kyc` | `createSession` e `getDecision` com timeout, repetição e breaker próprios, classes de falha (indisponível, credencial, inesperada) | Didit, `cockatiel`, LC-U3-09 |
| LC-U3-06 | Adapter `KycProvider` do mock | `kyc` | Sessão falsa e decisão só depois do aviso de conclusão. Só com `ADAPTER_KYC=mock` | Trava de mocks (U1) |
| LC-U3-07 | Política do mock por CPF | Função pura no `kyc` | Mapa do último dígito do CPF para a decisão (FR-09) | LC-U3-03 |
| LC-U3-08 | Consumidor `AccountStatusChanged` e `PushSender` | Worker, módulo `notification` | Decide se envia, busca o token, envia pelo Expo (ou mock) e trata `DeviceNotRegistered` | `OutboxDispatcher` (U1), Expo Push |
| LC-U3-09 | Amostragem de logs e métricas do KYC | Biblioteca no backend | No máximo 1 linha por motivo a cada 10 s por origem, e as métricas EMF de operação e de negócio | Logger e métricas da U1 |
| LC-U3-10 | Repositórios do KYC | `kyc` e `account` (RDS) | Sessões, eventos processados, tokens de push e leitura do histórico. Consultas com `FOR UPDATE` e `SKIP LOCKED` | RDS |
| LC-U3-11 | `KycReconciliationJob` | Worker | Consulta a Didit das sessões candidatas, uma por transação | LC-06 (trava 2004), LC-U3-03 e 05 |
| LC-U3-12 | `MockReviewResolverJob` | Worker, só com o mock | Resolve `EM_ANALISE` de CPF 8 e 9 depois do atraso (trava 2005) | LC-U3-03 e 07 |
| LC-U3-13 | `KycEventCleanupJob` | Worker | Apaga eventos processados com mais de 90 dias (trava 2006) | RDS |
| LC-U3-14 | `didit-adapter` e `push` | App (M7 e M8) | Encapsulam o SDK da Didit, a permissão de câmera e o registro do token do Expo | Módulos nativos |
| LC-U3-15 | Script de fumaça (`kyc:smoke`) | Máquina do desenvolvedor | Cria uma sessão no sandbox e lê a decisão com as credenciais do `.env` | Didit (sandbox) |

## Fluxo do webhook da Didit

```mermaid
sequenceDiagram
    participant D as Didit
    participant API
    participant V as Verificador
    participant DB as PostgreSQL
    participant OB as Outbox
    D->>API: POST /v1/webhooks/didit com X-Signature-V2 e X-Timestamp
    API->>DB: contar no limite por origem (600 por minuto)
    API->>V: bytes brutos e cabecalhos
    V-->>API: envelope valido ou erro 401 ou 400
    API->>DB: BEGIN, bloquear a conta, gravar o event_id
    API->>DB: bloquear a sessao, aplicar a decisao
    API->>DB: atualizar status, historico e sessao
    API->>OB: gravar AccountStatusChanged na mesma transacao
    API->>DB: COMMIT
    API-->>D: 200
```

### Text Alternative

```
Didit -> API: webhook assinado
API -> PostgreSQL: limite por origem
API -> Verificador: timestamp, assinatura em tempo constante, schema (401 ou 400 se falhar)
API -> PostgreSQL: uma transacao (conta bloqueada, event_id, sessao bloqueada, status, historico, sessao, outbox)
API -> Didit: 200
Erro interno: 500, a Didit repete e nada ficou gravado
```

## Fluxo do push

```mermaid
sequenceDiagram
    participant DB as PostgreSQL
    participant DP as OutboxDispatcher
    participant C as Consumidor
    participant E as Expo Push
    participant App
    DP->>DB: ler AccountStatusChanged em ordem por conta
    DP->>C: evento com accountId, from e to
    C->>C: from igual a EM_ANALISE e to final?
    C->>DB: buscar o token da conta
    C->>E: enviar texto fixo (timeout de 5 s, breaker)
    E-->>C: ticket ok, DeviceNotRegistered ou erro
    C->>DB: apagar o token se DeviceNotRegistered
    E-->>App: Ha uma atualizacao no seu cadastro
    App->>App: tocar abre o app e consulta GET /v1/accounts/me
```

### Text Alternative

```
O OutboxDispatcher entrega AccountStatusChanged ao consumidor, em ordem por conta.
O consumidor ignora mudanças que não saem de EM_ANALISE para APROVADA ou NEGADA.
Com token, envia o texto fixo ao Expo (5 s, breaker). DeviceNotRegistered apaga o token.
Outro erro relança, e o outbox repete com recuo (até 10 tentativas, depois FALHOU).
O app, ao tocar na notificação, consulta o status no backend.
```

## Fluxo da consulta periódica

```mermaid
sequenceDiagram
    participant W as KycReconciliationJob
    participant DB as PostgreSQL
    participant D as Didit
    W->>DB: advisory lock 2004
    W->>DB: escolher até 50 sessoes com SKIP LOCKED
    loop uma sessao por vez
        W->>D: GET decision (8 s, ate 2 repeticoes, breaker)
        D-->>W: status
        W->>DB: transacao de decisao (mesma do webhook)
    end
    W->>DB: marcar poll_stopped_at e KycResultOverdue se passou do limite
```

### Text Alternative

```
A rotina toma o advisory lock 2004 e escolhe até 50 sessões candidatas sem esperar as bloqueadas.
Para cada sessão, consulta a Didit fora de qualquer transação e aplica o resultado pela mesma transação do webhook.
Sessão sem resultado depois do limite recebe poll_stopped_at e a métrica KycResultOverdue.
```
