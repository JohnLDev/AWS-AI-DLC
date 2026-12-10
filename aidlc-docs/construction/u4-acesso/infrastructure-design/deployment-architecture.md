# Arquitetura de implantação: U4 Acesso
A U4 é implantada como parte dos serviços API e worker da U1. Não há serviço próprio. Os artefatos novos são a migração `004_auth_sessions.ts`, as variáveis, a configuração do app client do Cognito, a regra de taxa do WAF e os alarmes, listados no `infrastructure-design.md`.
## Ordem de implantação
1. **Terraform (U1b):** aplica a regra de taxa do WAF para `/v1/auth/`, os parâmetros SSM, os alarmes e o filtro de métrica. O app client do Cognito é criado ou atualizado com as opções da seção "Cognito". A mudança é compatível com a versão anterior do backend: com a rotação ligada ou desligada, a API da U2 só usa `AdminInitiateAuth`.
2. **Migração `004_auth_sessions.ts`:** o passo de migração roda com a role `kyc_migrator`. Cria as 2 tabelas, os índices e as permissões da role `kyc_app`. É aditiva e compatível com a versão anterior.
3. **Deploy blue/green** da API e do worker com a nova imagem, com bake time de 10 minutos e rollback por alarme (U1). O worker passa a rodar o `AuthCleanupJob`.
4. **Verificação em Build and Test:**
   - login nos 4 status e erro de credencial
   - bloqueio na terceira tentativa e desbloqueio automático (com `LOGIN_FAILURE_MIN_MS` e o prazo reduzidos no `workshop`)
   - renovação, reuso fora da tolerância (família revogada e alarme) e repetição dentro de 12 s
   - logout e renovação recusada depois dele
   - `GetTokensFromRefreshToken` com `ALLOW_REFRESH_TOKEN_AUTH` desligado (ver "Confirmação pendente")
   - medição de tempo de 200 logins com e sem conta (RT-21), diferença de mediana abaixo de 50 ms
5. **Build do app:** sem módulo nativo novo. Um build normal do app (ou o do Appium) basta.
## Fluxo de rede da U4
```mermaid
flowchart LR
    APP["App no aparelho"] -->|"POST login, refresh, DELETE logout, GET home"| CF["CloudFront e WAF"]
    CF --> ALB["ALB"]
    ALB --> API["API (subnets privadas)"]
    API --> RDS[("RDS: login_lockouts e refresh_token_families")]
    API -->|"NAT"| COG["Cognito: AdminInitiateAuth, GetTokensFromRefreshToken, RevokeToken"]
    WRK["Worker: AuthCleanupJob"] --> RDS
```
### Text Alternative
```
App -> CloudFront (WAF com regra de taxa para /v1/auth/) -> ALB -> API nas subnets privadas
API -> RDS (login_lockouts e refresh_token_families)
API -> Cognito pela saida NAT (login, renovacao e revogacao)
Worker -> RDS (limpeza das duas tabelas)
```
## Rollback
- **Aplicação:** blue/green, como no RB-01 da U1.
- **Banco:** a migração `004` não é desfeita. A versão anterior ignora as tabelas novas. Uma migração que remove algo só pode entrar num deploy posterior (expand and contract).
- **Famílias durante o rollback:** se a versão anterior (sem `SessionService`) voltar, ela emite e renova tokens sem gravar famílias. Na volta da versão nova, tokens sem família são aceitos uma vez e passam a ter família na renovação (NFR Design, seção 2).
- **Cognito:** desligar a rotação volta a renovação para o mesmo refresh token. O `SessionService` trata a resposta sem novo token mantendo a família. Reativar é uma mudança de configuração, sem efeito sobre as sessões vivas além da regra de rotação.
- **Bloqueios em curso:** o estado de `login_lockouts` é independente da versão da aplicação e continua valendo no rollback e na volta.
## Ambiente local (antes da U1b)
| Componente | Local |
|---|---|
| Cognito | `ADAPTER_IDENTITY=mock`, com rotação, tolerância, família e reuso em memória e RS256 local (U2). Sem rede e sem AWS. |
| Bloqueio e famílias | PostgreSQL do Docker Compose, com a migração `004` aplicada pelo `npm run migrate` |
| Piso de tempo | `LOGIN_FAILURE_MIN_MS` (600 por padrão) e pode ser baixado em testes automáticos. Nos testes de tempo, usa-se um relógio injetável |
| Limites e bloqueio nos cenários do Appium | `RATE_LIMIT_LOGIN_PER_IP_MINUTE` alto no `run-e2e.sh`. O cenário do bloqueio usa um CPF de conta nova para não bloquear os outros |
| Roles de banco | Uma role única. Os testes de integração cobrem as permissões esperadas pelo conteúdo da migração |
| Varredura de segredos | Segue sem pipeline até a U1b (decisão do usuário na U3) |
