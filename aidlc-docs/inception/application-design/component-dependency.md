# Dependências entre componentes

## Matriz de dependências entre módulos

A linha depende da coluna. "S" é chamada síncrona à interface pública. "E" é evento via outbox.

| De / Para | registration | consent | account | kyc | auth | notification |
|---|---|---|---|---|---|---|
| registration | — | | S (`existsByCpf`) | | | |
| consent | | — | | | | |
| account | | | — | | | E (`AccountStatusChanged`) |
| kyc | | | S (`applyKycDecision`, CPF para o mock) | — | | |
| auth | | | S (`getMyAccount`, `findIdByCpf`) | | — | |
| notification | | | | | | — |
| S1 AccountCreationService | S | S | S | | S | |

Regras:
- Nenhum módulo acessa as tabelas de outro. O acesso passa sempre pela interface pública.
- `consent` e `notification` não dependem de outros módulos de domínio, o que reduz o acoplamento.
- Não há dependência circular. O `account` publica eventos e não conhece o `notification`.
- Os adapters externos (Didit, Cognito, Expo) só são usados pelo módulo dono do port: `kyc`, `auth` e `notification`.

## Padrões de comunicação

| Comunicação | Padrão | Motivo |
|---|---|---|
| App e API | REST/JSON com HTTPS. JWT nas rotas autenticadas e token do rascunho no cadastro | NFR-PLT-05, SECURITY-08 |
| Didit e API | Webhook HTTPS com HMAC | FR-08 |
| Módulo e módulo, mesma requisição | Chamada síncrona em processo | Simplicidade dentro do monólito |
| Status e push | Outbox transacional, entregue pelo worker | Nenhum evento se perde, e a falha do Expo não afeta o status |
| API ou worker e serviços externos | Timeout, retentativa e circuit breaker (P6) | RESILIENCY-10 |
| Worker e worker (2 tasks) | Trava no banco | Execução única das rotinas |

## Diagrama de dependências

```mermaid
flowchart LR
    App["App Expo"]
    subgraph API["Serviço API (ECS)"]
        REG["registration"]
        CON["consent"]
        ACC["account"]
        KYC["kyc"]
        AUT["auth"]
        NOTA["notification (rotas)"]
    end
    subgraph WRK["Serviço Worker (ECS)"]
        OUT["OutboxDispatcher"]
        REC["KycReconciliationJob"]
        MOK["MockReviewResolverJob"]
        DRC["DraftCleanupJob"]
    end
    DB[("RDS PostgreSQL")]
    COG["Cognito"]
    DID["Didit"]
    EXP["Expo Push"]

    App --> API
    App --> DID
    DID -->|webhook| KYC
    REG --> ACC
    KYC --> ACC
    AUT --> ACC
    ACC -->|outbox| DB
    REG --> DB
    CON --> DB
    KYC --> DB
    AUT --> DB
    NOTA --> DB
    AUT --> COG
    KYC --> DID
    OUT --> DB
    OUT --> EXP
    REC --> DID
    REC --> DB
    MOK --> DB
    DRC --> DB
```

### Text Alternative

```
App -> API (REST) e App -> Didit (SDK)
Didit -> API/kyc (webhook)
registration -> account (CPF já existe?)
kyc -> account (aplicar decisão)
auth -> account (status e próximo passo); auth -> Cognito
account -> outbox (no banco) -> Worker/OutboxDispatcher -> Expo Push
Worker/KycReconciliationJob -> Didit e banco
Worker/MockReviewResolverJob e DraftCleanupJob -> banco
Todos os módulos -> RDS PostgreSQL (cada um nas próprias tabelas)
```

## Fluxo de dados pessoais (LGPD)

| Dado | Origem | Onde fica | Quem acessa |
|---|---|---|---|
| Nome, CPF, nascimento, e-mail, renda, endereço, celular | App | Rascunho, depois a conta, no RDS (criptografado) | `registration`, `account` |
| Senha | App | Só no Cognito | `auth`, apenas na chamada |
| Imagens de documento e selfie | App (SDK) | Só na Didit | Nenhum componente da Luby |
| Resultado e ID da sessão Didit | Didit | RDS | `kyc`, `account` |
| Aceites (versão, hash) | App e backend | RDS, só inserção | `consent` |
| Token de push | App | RDS | `notification` |
| Texto do push | Worker | Expo (internacional) | Sem dados pessoais |
