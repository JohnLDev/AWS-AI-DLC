# Arquitetura de implantação: U2 Cadastro e credenciais

A U2 é implantada como parte dos serviços API e worker da U1. Não há serviço próprio. Os artefatos novos são as migrações, as variáveis e as permissões listadas no `infrastructure-design.md`.

## Ordem de implantação

1. **Terraform (U1b):** o pipeline aplica Cognito, segredos, parâmetros, roles de banco, permissões e alarmes.
2. **Migrações da U2:** o passo de migração roda com a role `kyc_migrator`. As migrações criam:
   - tabelas novas: `registration_drafts`, `phone_verification_codes`, `consent_documents`, `consent_document_current`, `consent_records`, `accounts`, `account_status_history`, `rate_limit_counters`, `identity_intents`
   - gatilhos de imutabilidade
   - documentos de exemplo publicados (FR-05)
   - permissões da role `kyc_app`

   Todas são aditivas e compatíveis com a versão anterior.
3. **Deploy blue/green:** a API e o worker sobem com a nova imagem, com bake time de 10 minutos e rollback por alarme (U1).

## Fluxo de rede da U2

```mermaid
flowchart LR
    App["App"] --> CF["CloudFront e WAF"]
    CF -->|"CloudFront-Viewer-Address"| ALB["ALB"]
    ALB --> API["API (subnets privadas)"]
    API --> RDS[("RDS")]
    API -->|"NAT"| COG["Cognito"]
    API -->|"NAT"| PWN["api.pwnedpasswords.com"]
    API -->|"VPC endpoint"| SM["Secrets Manager e SSM"]
    WRK["Worker"] --> RDS
    WRK -->|"NAT"| COG
```

### Text Alternative

```
App -> CloudFront (WAF; acrescenta CloudFront-Viewer-Address) -> ALB -> API nas subnets privadas
API -> RDS; API -> Cognito e Pwned Passwords pela saída NAT; API -> Secrets Manager e SSM por VPC endpoint
Worker -> RDS; Worker -> Cognito pela saída NAT (limpeza de identidades órfãs)
```

## Rollback

- **Aplicação:** blue/green, como no RB-01 da U1.
- **Banco:** as migrações da U2 não são desfeitas. A versão anterior ignora as tabelas novas. Uma migração que remove algo só pode entrar num deploy posterior (expand and contract).
- **Cognito:** as mudanças de configuração do user pool passam pelo processo de mudança e podem ser revertidas pelo Terraform. A proteção contra exclusão impede apagar o pool por engano.

## Ambiente local (antes da U1b)

| Componente | Local |
|---|---|
| Cognito | Adapter mock (`ADAPTER_IDENTITY=mock`), com scrypt e RS256 em memória |
| Pwned Passwords | Chamada real pela internet. `PWNED_CHECK_ENABLED=false` desliga a chamada nos testes automatizados. |
| Peppers | `.env` local, com valores gerados por `openssl rand -base64 32` |
| IP do cliente | `CLIENT_IP_SOURCE=socket` |
| Roles de banco | Uma role única. Os gatilhos são testados na integração. |
