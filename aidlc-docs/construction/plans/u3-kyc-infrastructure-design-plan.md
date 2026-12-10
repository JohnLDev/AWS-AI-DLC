# Infrastructure Design Plan: U3 KYC e notificação

## Análise

A U3 não cria serviço próprio. Ela roda na API e no worker da U1 e usa os componentes da U1b: CloudFront, WAF, ALB, ECS, RDS, Secrets Manager, SSM, NAT, CloudWatch e SNS. As escolhas de infraestrutura que a U3 exige já foram feitas nas etapas anteriores:

| Necessidade | Decisão já tomada | Origem |
|---|---|---|
| Webhook público | Passa por CloudFront (domínio padrão, sem domínio próprio), WAF e ALB | U1 Infrastructure Design (pergunta 1, opção C), `POST /v1/webhooks/didit` |
| Corpo de até 1 MB e cabeçalhos de assinatura | Parser próprio da rota e verificação no backend | U3 NFR Design (pergunta 1) |
| Credenciais da Didit | API key e segredo do webhook no Secrets Manager, `workflow_id` no SSM | U3 NFR Requirements (U3-NFR-SEG-03) |
| Saída para Didit e Expo | HTTPS pelo NAT | U1 (VPC com NAT), U3 NFR Design (resiliência) |
| Permissões do banco | `kyc_migrator` e `kyc_app`, com privilégio mínimo | U2 NFR Design (pergunta 5) |
| Alarmes e dashboard | SNS da U1, namespace `KycOnboarding` | U3 NFR Design (perguntas 2 e 3) |
| Varredura de segredos no pipeline | Adiada para a U1b | U3 Functional Design (esclarecimento 1, B) |

**Ponto novo que o mapeamento revelou:** o conjunto de regras comum do WAF (`AWSManagedRulesCommonRuleSet`) bloqueia corpos acima de 8 KB (`SizeRestrictions_BODY`), e o WAF do CloudFront inspeciona por padrão só os primeiros 16 KB. O webhook da Didit pode passar disso, porque os eventos `Approved`, `Declined`, `In Review` e `Abandoned` trazem o objeto `decision`. A rota do webhook precisa de tratamento próprio no WAF (ver `infrastructure-design.md`). Como o CloudFront ainda não existe, o item entra na lista da U1b e é confirmado no Build and Test com o webhook real.

Não há perguntas novas. Os pontos que dependem da conta AWS (perguntas 2, 3, 4, 5, 7, 8 e 9 da U1) continuam no item U1b, adiado pelo usuário.

## Etapas de execução

- [x] 1. Gerar `aidlc-docs/construction/u3-kyc/infrastructure-design/infrastructure-design.md`, mapeando os componentes LC-U3 para os recursos AWS que a U1b precisa criar ou configurar
- [x] 2. Gerar `deployment-architecture.md`, com a ordem de implantação, o fluxo de rede, o roteiro de configuração na Didit e no Expo, o rollback e o ambiente local
- [x] 3. Atualizar `aidlc-docs/construction/shared-infrastructure.md` com o que a U3 exige da infraestrutura compartilhada
- [x] 4. Avaliar a conformidade das extensões
