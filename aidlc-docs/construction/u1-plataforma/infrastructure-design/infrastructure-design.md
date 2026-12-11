# Infrastructure Design: U1 Plataforma (parcial)

**Situação:** parcial. A pedido do usuário, a parte AWS foi adiada para o item **U1b Infraestrutura AWS** ("Podemos decidir isso depois e partirmos para executar local?", confirmado com "Confirmo"). Ela precisa ser concluída antes do Build and Test.

## Decisões já tomadas

| Pergunta | Decisão |
|---|---|
| 1. Domínio e HTTPS | C: sem domínio próprio no workshop. CloudFront na frente do ALB, com o certificado padrão `*.cloudfront.net`. O WAF fica associado ao CloudFront, e o ALB só aceita tráfego vindo do CloudFront. |
| 6. Cognito e senhas vazadas | B: o nome de usuário no Cognito é um UUID, e o CPF fica só no banco da aplicação. O Cognito fica no plano Essentials, e o login é feito pelo backend com `AdminInitiateAuth`. A checagem de senha vazada usa a API Pwned Passwords com k-anonimato, enviando só os 5 primeiros caracteres do SHA-1. Se a API estiver indisponível, o cadastro segue e o evento é registrado. |

## Mudanças em relação ao NFR Design

- **WAF:** sai do ALB e vai para o CloudFront. As regras definidas no NFR Design não mudam.
- **ALB:** passa a aceitar só tráfego vindo do CloudFront. Para isso, usa o prefix list gerenciado do CloudFront no security group e um cabeçalho secreto conferido na listener rule.

## Perguntas da U1b (recomendações aplicadas no Terraform)

Em 2026-12-11, o usuário pediu o Terraform. As recomendações abaixo viraram os valores padrão das variáveis de `infra/` e podem ser alteradas ali. Detalhes em `aidlc-docs/construction/u1b-infraestrutura/deployment-architecture.md`.

| Pergunta | Recomendação registrada |
|---|---|
| 2. Conta AWS | Conta dedicada, com o ID informado por variável |
| 3. RDS | `db.t4g.medium` Multi-AZ, versão major mais recente do RDS, gp3 de 20 GB |
| 4. Fargate | ARM64. API com 0,5 vCPU e 1 GB, worker com 0,25 vCPU e 0,5 GB. |
| 5. NAT | Um NAT gateway por zona |
| 7. Lock do state | Lock nativo do S3 |
| 8. E-mails | Por variável do Terraform |
| 9. Budgets | Alertas em 50%, 80% e 100% |

## Implicações para o desenvolvimento local

- Os adapters do Cognito, da Didit e do Expo rodam em modo mock até a U1b existir. A troca para os serviços reais é feita por configuração.
- O webhook da Didit precisa de URL pública com HTTPS. Localmente, o resultado pode ser obtido pela consulta periódica (KYC-04) ou por um túnel temporário.
- O `deployment-architecture.md` e o `shared-infrastructure.md` serão gerados na U1b.
