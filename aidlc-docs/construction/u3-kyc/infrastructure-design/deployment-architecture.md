# Arquitetura de implantação: U3 KYC e notificação

A U3 é implantada como parte dos serviços API e worker da U1. Não há serviço próprio. Os artefatos novos são a migração `003_kyc.ts`, as variáveis, os segredos, as permissões e a rota pública do webhook, listados no `infrastructure-design.md`.

## Ordem de implantação

1. **Contas e credenciais fora da AWS (uma vez por ambiente):**
   - Didit: aplicação do ambiente (sandbox no `workshop`), workflow de KYC publicado e sem NFC, chave de API e destino do webhook.
   - Expo: projeto (EAS), credenciais APNs e FCM.
2. **Terraform (U1b):** o pipeline aplica os segredos, os parâmetros, a rota do webhook no CloudFront e no WAF, as permissões IAM e os alarmes. Os valores dos segredos entram pelo processo de mudança.
3. **Migração `003_kyc.ts`:** o passo de migração roda com a role `kyc_migrator`. A migração cria as 3 tabelas novas, os índices e as permissões da role `kyc_app`. É aditiva e compatível com a versão anterior.
4. **Deploy blue/green** da API e do worker com a nova imagem, com bake time de 10 minutos e rollback por alarme (U1).
5. **Cadastrar a URL do webhook na Didit:** só depois que o CloudFront existir. Usar o evento `status.updated`. Conferir com o evento de teste da Didit: resposta `200` e a métrica `WebhookRejected` sem aumento.
6. **Build do app:** novo dev client (ou build de Release) com os 3 módulos nativos e o `projectId` do Expo.

## Fluxo de rede da U3

```mermaid
flowchart LR
    DID["Didit"] -->|"POST webhook assinado"| CF["CloudFront e WAF"]
    CF --> ALB["ALB"]
    ALB --> API["API (subnets privadas)"]
    API --> RDS[("RDS")]
    API -->|"NAT"| DAPI["verification.didit.me"]
    API -->|"VPC endpoint"| SM["Secrets Manager e SSM"]
    WRK["Worker"] --> RDS
    WRK -->|"NAT"| DAPI
    WRK -->|"NAT"| EXPO["exp.host"]
    EXPO -.->|"push"| APP["App no aparelho"]
    APP --> CF
```

### Text Alternative

```
Didit -> CloudFront (WAF com tratamento próprio do caminho do webhook) -> ALB -> API nas subnets privadas
API -> RDS; API -> verification.didit.me pela saída NAT (criar sessão); API -> Secrets Manager e SSM por VPC endpoint
Worker -> RDS; Worker -> verification.didit.me pela saída NAT (consulta periódica); Worker -> exp.host pela saída NAT (push)
Expo -> aparelho (push); App -> CloudFront (API)
```

## Rollback

- **Aplicação:** blue/green, como no RB-01 da U1.
- **Banco:** as migrações da U3 não são desfeitas. A versão anterior ignora as tabelas novas, e as sessões e os eventos gravados continuam coerentes. Uma migração que remove algo só pode entrar num deploy posterior (expand and contract).
- **Webhook durante o deploy:** as duas versões compartilham o banco. Um evento tratado pela versão nova ou pela antiga resulta no mesmo estado. Se um deploy falhar e a rota ficar indisponível, a Didit repete os eventos e a consulta periódica cobre o que se perder.
- **Credenciais:** a troca de uma credencial que falha se desfaz restaurando a versão anterior do segredo (o Secrets Manager guarda as versões) e reiniciando (RB-18).

## Ambiente local (antes da U1b)

| Componente | Local |
|---|---|
| Didit | `ADAPTER_KYC=mock` para o desenvolvimento e o Appium, sem rede. Com `ADAPTER_KYC=real` e as credenciais do sandbox no `services/backend/.env`, a consulta periódica busca o resultado real. Sem URL pública, o webhook só é exercitado pelos testes automáticos. |
| Credenciais da Didit | `services/backend/.env`, ignorado pelo Git e pelo Docker. O `.env.example` traz só os nomes, sem valores. |
| Expo Push | `ADAPTER_PUSH=mock`, que só registra em log. O push real exige o `projectId` do Expo, APNs e FCM. |
| Webhook real | Fora do escopo local. Validado no Build and Test com a URL do CloudFront. |
| Script de fumaça | `npm run kyc:smoke` cria uma sessão no sandbox e lê a decisão (manual, fora do CI) |
| Roles de banco | Uma role única. Os gatilhos de imutabilidade continuam testados na integração. |
| Varredura de segredos | Não há no pipeline até a U1b (decisão do usuário). Até lá, o `.gitignore` e o `.dockerignore` protegem o `.env`, e cada commit é conferido. |
