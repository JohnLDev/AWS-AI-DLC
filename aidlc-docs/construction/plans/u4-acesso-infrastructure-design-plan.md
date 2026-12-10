# Infrastructure Design Plan: U4 Acesso
## Análise
A U4 não cria serviço próprio. Ela roda na API e no worker da U1 e usa os componentes da U1b: CloudFront, WAF, ALB, ECS, RDS, Cognito, Secrets Manager, SSM, NAT, CloudWatch e SNS. As escolhas de infraestrutura que a U4 exige já foram feitas nas etapas anteriores:
| Necessidade | Decisão já tomada | Origem |
|---|---|---|
| Rotas públicas de login e renovação | Passam por CloudFront (domínio padrão), WAF e ALB como as demais rotas | U1 Infrastructure Design (pergunta 1, opção C) |
| IP do cliente para os limites por IP | Origin request policy com `CloudFront-Viewer-Address` | U2 NFR Design, seção 1 |
| Cognito: pool, app client, `PreventUserExistenceErrors` e rotação de refresh token | Definidos para a U4 | U2 Infrastructure Design, seção "Cognito" |
| Chamadas ao Cognito pela API | Saída HTTPS pelo NAT, com o breaker da U2 | U2 e U4 NFR Design |
| Tabelas novas e permissões do banco | `kyc_migrator` e `kyc_app`, com privilégio mínimo | U2 NFR Design (pergunta 5) |
| Alarmes e dashboard | SNS da U1, namespace `KycOnboarding` | U4 NFR Design, seção 6 |
**Pontos novos que o mapeamento revelou:**
1. O NFR Requirements da U4 pede o fluxo `REFRESH_TOKEN_AUTH` desligado, e o Infrastructure Design da U2 listava `ALLOW_REFRESH_TOKEN_AUTH` ligado. Com a rotação ligada, a documentação do Cognito diz que esse fluxo não funciona e deve ser desligado. O desenho da U4 desliga o fluxo e confirma no Build and Test que `GetTokensFromRefreshToken` funciona assim. O texto da U2 é corrigido.
2. Uma regra de taxa no WAF para `/v1/auth/` (defesa em camada, antes do ALB) entra na lista da U1b.
3. A migração `004_auth_sessions` e as permissões da role `kyc_app` para as duas tabelas novas.
Não há perguntas novas. Os pontos que dependem da conta AWS (perguntas 2, 3, 4, 5, 7, 8 e 9 da U1) continuam no item U1b, adiado pelo usuário.
## Etapas de execução
- [x] 1. Gerar `aidlc-docs/construction/u4-acesso/infrastructure-design/infrastructure-design.md`, mapeando os componentes LC-U4 para os recursos AWS que a U1b precisa criar ou configurar
- [x] 2. Gerar `deployment-architecture.md`, com a ordem de implantação, o fluxo de rede, o rollback e o ambiente local
- [x] 3. Atualizar `aidlc-docs/construction/shared-infrastructure.md` com o que a U4 exige da infraestrutura compartilhada e corrigir o app client no texto da U2
- [x] 4. Avaliar a conformidade das extensões
