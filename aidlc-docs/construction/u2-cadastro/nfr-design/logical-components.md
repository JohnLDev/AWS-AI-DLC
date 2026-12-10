# Componentes lógicos: U2 Cadastro e credenciais

Os componentes LC-01 a LC-13 da U1 continuam valendo. Abaixo estão só os componentes novos.

| ID | Componente | Onde roda | Função | Integra com |
|---|---|---|---|---|
| LC-U2-01 | Resolução do IP do cliente | Middleware da API | Lê o `CloudFront-Viewer-Address` (AWS) ou o socket (`local`), e reduz IPv6 a `/64` | LC-01 e LC-02 (CloudFront, ALB), LC-U2-02 |
| LC-U2-02 | Limitador de taxa | Biblioteca da API, com tabela `rate_limit_counters` | Janela fixa atômica com HMAC do assunto | RDS, `RATE_LIMIT_PEPPER`, métricas |
| LC-U2-03 | Autenticador `draft` | Middleware da API | Resolve o rascunho pelo hash do `X-Registration-Token` | `registration` |
| LC-U2-04 | Autenticador `jwt` | Middleware da API | Valida o JWT com jose (JWKS do Cognito ou chave do mock) | Cognito (U1b) ou mock |
| LC-U2-05 | Adapter `IdentityProvider` | `auth` | Cognito (`Admin*`) ou mock em memória (scrypt e RS256) | LC-07 (políticas da U1) |
| LC-U2-06 | Adapter `BreachedPasswordChecker` | `auth` | Pwned Passwords com k-anonimato, breaker próprio | Internet pelo NAT (U1b) |
| LC-U2-07 | Adapter `PhoneCodeSender` | `registration` | Simulado (`000000`) ou real (recusa iniciar até existir) | Trava de mock da U1 |
| LC-U2-08 | Intenções de identidade | Tabela `identity_intents` e rotina do worker | Evita usuário órfão no Cognito | LC-04 (worker), LC-U2-05 |
| LC-U2-09 | Gatilhos de imutabilidade | RDS | Recusam alterar, apagar e `TRUNCATE` em aceites, documentos e histórico | Roles de banco (U1b) |
| LC-U2-10 | Rotinas de limpeza | Worker | `DraftCleanupJob`, `RateLimitCleanupJob`, `IdentityReconcileJob` | LC-06 (travas), RDS, Cognito |

## Fluxo da criação de conta

```mermaid
sequenceDiagram
    participant App
    participant API
    participant RL as Limitador
    participant PW as Pwned Passwords
    participant DB as PostgreSQL
    participant IdP as Cognito ou mock
    App->>API: POST /v1/accounts (token do rascunho, senha)
    API->>RL: contar criação por IP
    API->>DB: carregar o rascunho completo
    API->>PW: checar o prefixo SHA-1 (breaker, 2 s)
    API->>DB: gravar a intenção de identidade
    API->>IdP: criar o usuário (username = accountId)
    API->>DB: transação com conta, histórico, aceites e rascunho, apagando a intenção
    API->>IdP: autenticar e obter os tokens
    API-->>App: 201 com accountId, status, nextStep e tokens
```

### Text Alternative

```
App -> API: cria a conta com o token do rascunho e a senha
API -> limitador (por IP) -> PostgreSQL (rascunho) -> Pwned Passwords (prefixo SHA-1, breaker de 2 s)
API -> PostgreSQL (intenção) -> Cognito ou mock (cria o usuário)
API -> PostgreSQL (uma transação: conta, histórico, aceites, rascunho concluído, intenção apagada)
API -> Cognito ou mock (autentica) -> App recebe 201 com os tokens
Worker: IdentityReconcileJob apaga do Cognito usuários de intenções com mais de 15 minutos
```
