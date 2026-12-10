# Infrastructure Design Plan: U2 Cadastro e credenciais

## Análise

A U2 não cria infraestrutura própria. Ela usa os componentes da U1b: VPC, ALB, CloudFront, WAF, ECS da API e do worker, RDS, Cognito, Secrets Manager, SSM, CloudWatch e SNS. As escolhas que a U2 exige já foram feitas nas etapas anteriores:

| Necessidade | Decisão já tomada | Origem |
|---|---|---|
| Usuários e tokens | Cognito com nome de usuário UUID, plano Essentials, access token de 15 min e refresh token de 7 dias | U1 Infrastructure Design (pergunta 6), FR-12 |
| Senhas vazadas | Pwned Passwords pela internet, com saída pelo NAT | U1 Infrastructure Design (pergunta 6) |
| IP do cliente | `CloudFront-Viewer-Address` | U2 NFR Design (pergunta 1) |
| Segredos | `PHONE_CODE_PEPPER` e `RATE_LIMIT_PEPPER` no Secrets Manager | U2 NFR Requirements (pergunta 3) |
| Imutabilidade | Roles `kyc_migrator` e `kyc_app` | U2 NFR Design (pergunta 5) |
| Alarmes | 6 alarmes no SNS da U1 | U2 NFR Design (pergunta 4) |

Não há perguntas novas. Os pontos que dependem da conta AWS (perguntas 2, 3, 4, 5, 7, 8 e 9 da U1) continuam no item U1b, adiado pelo usuário.

## Etapas de execução

- [x] 1. Gerar `aidlc-docs/construction/u2-cadastro/infrastructure-design/infrastructure-design.md`, mapeando os componentes LC-U2 para os recursos AWS que a U1b precisa criar ou configurar
- [x] 2. Gerar `deployment-architecture.md`, com permissões IAM, configuração do Cognito, parâmetros, segredos e rede necessários para a U2
- [x] 3. Registrar em `aidlc-docs/construction/shared-infrastructure.md` o que a U2 exige da infraestrutura compartilhada
- [x] 4. Avaliar a conformidade das extensões
