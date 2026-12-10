# Infrastructure Design: U3 KYC e notificação

**Situação:** o mapeamento está completo, e a criação dos recursos depende da U1b. A U3 roda inteira no ambiente local com `ADAPTER_KYC=mock` e `ADAPTER_PUSH=mock`, e a Didit real é exercitada pela consulta periódica e pelo script de fumaça (esclarecimento 2, A).

## Mapeamento dos componentes lógicos

| Componente | Recurso AWS | Configuração exigida pela U3 |
|---|---|---|
| LC-U3-01 Rota de corpo bruto | CloudFront, WAF e ALB (U1b) | A rota `POST /v1/webhooks/didit` precisa chegar à API com o corpo inteiro (até 1 MB) e os cabeçalhos de assinatura. Ver "Rota do webhook". |
| LC-U3-02 Verificador do webhook | Secrets Manager (U1b) | `DIDIT_WEBHOOK_SECRET` na task da API |
| LC-U3-03 `KycDecisionService` | RDS e ECS (API e worker) | Nenhuma além das permissões de banco |
| LC-U3-04 Máquina de estados | Nenhum | Código |
| LC-U3-05 Adapter da Didit | NAT gateway e Secrets Manager (U1b) | Saída HTTPS para `verification.didit.me`. `DIDIT_API_KEY` na API e no worker. `DIDIT_WORKFLOW_ID` no SSM. |
| LC-U3-06 e 07 Mock | Nenhum | Só `local` e `workshop` (trava de mocks da U1) |
| LC-U3-08 Consumidor e `PushSender` | NAT gateway e Secrets Manager (U1b) | Saída HTTPS para `exp.host`. `EXPO_ACCESS_TOKEN` (opcional) na task do worker. |
| LC-U3-09 Amostragem de logs e métricas | CloudWatch Logs e métricas EMF (U1b) | Filtro de métrica para as respostas do webhook (ver "Alarmes") |
| LC-U3-10 Repositórios | RDS (U1b) | Tabelas da migração `003_kyc.ts`. Permissões da role `kyc_app` (ver "Banco"). |
| LC-U3-11 a 13 Rotinas | ECS do worker | Nenhuma além da U1 (advisory lock no RDS, chaves 2004 a 2006) |
| LC-U3-14 App: `didit-adapter` e `push` | EAS, APNs e FCM (fora da AWS) | Ver "Aplicativo" |
| LC-U3-15 Script de fumaça | Nenhum (máquina do desenvolvedor) | `.env` local |

## Rota do webhook

O webhook é o único ponto público da U3, e a Didit o chama de fora.

| Camada | Configuração |
|---|---|
| URL entregue à Didit | `https://<domínio padrão do CloudFront>/v1/webhooks/didit`. Não há domínio próprio (pergunta 1 da U1, opção C). A URL só é conhecida depois que a U1b criar o CloudFront. |
| CloudFront, comportamento do caminho | Métodos permitidos incluem `POST`. Política de cache sem cache (`CachingDisabled`). Origin request policy dedicada que encaminha `Content-Type`, `X-Timestamp`, `X-Signature`, `X-Signature-V2`, os cabeçalhos `-Previous` correspondentes e `CloudFront-Viewer-Address`. Cabeçalhos não listados não vão à origem. |
| WAF, conjunto de regras comum | O `AWSManagedRulesCommonRuleSet` tem a regra `SizeRestrictions_BODY`, que bloqueia corpos acima de 8 KB. Para este caminho, a regra fica em `Count` (ou o conjunto recebe uma instrução de escopo que exclui `/v1/webhooks/didit`). O limite de inspeção de corpo do WAF do CloudFront sobe de 16 KB para 64 KB, se o custo permitir. Acima disso, o WAF só inspeciona o início do corpo, e o controle passa a ser a assinatura. |
| WAF, regra de taxa | Regra baseada em taxa para o caminho do webhook (por exemplo, 2.000 requisições por 5 minutos por IP), além do limite de 600 por minuto por origem da aplicação. Os dois não se substituem: o WAF protege antes do ALB, e a aplicação conta por origem e janela fixa. |
| ALB | A regra do listener encaminha o caminho para o target group da API. O timeout ocioso padrão (60 s) basta. |
| Aplicação | Corpo bruto de até 1 MB só nesta rota (LC-U3-01), `X-Timestamp` dentro de 300 s e assinatura em tempo constante (LC-U3-02). |

**Confirmação pendente (U1b e Build and Test):** o tamanho real do webhook com o objeto `decision` e o comportamento do WAF com ele só se conhecem com o CloudFront criado e um webhook real. Se o WAF devolver `403` ao webhook, a métrica `WebhookRejected` não sobe (a requisição não chega à API). Por isso a lista de verificação da U1b inclui um teste de ponta a ponta com o evento de teste da Didit.

## Banco (RDS)

A migração `003_kyc.ts` roda com a role `kyc_migrator` e é aditiva e compatível com a versão anterior. Ela cria as tabelas `kyc_sessions`, `kyc_processed_events` e `push_tokens`, os índices (ver NFR Design, seção 12) e as permissões abaixo para a role `kyc_app`:

| Tabela | Permissões de `kyc_app` | Motivo |
|---|---|---|
| `kyc_sessions` | `SELECT`, `INSERT`, `UPDATE` | Cria, substitui e resolve sessões |
| `kyc_processed_events` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | Idempotência, resultado do evento e limpeza de 90 dias |
| `push_tokens` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | Registro, troca e remoção |
| `accounts` | `UPDATE` só nas colunas `status`, `kyc_retry_count` e `updated_at` | Máquina de estados e nova tentativa. Os dados pessoais não podem ser alterados pela aplicação. |
| `account_status_history` | `INSERT` e `SELECT` (já existem) | Continua imutável. Nada novo. |

As tabelas novas não têm gatilho de imutabilidade. O histórico, que é a trilha de auditoria, já tem.

## Permissões IAM

| Role | Ações | Recurso |
|---|---|---|
| Task da API | `secretsmanager:GetSecretValue` | ARNs de `kyc/<ambiente>/didit-api-key` e `kyc/<ambiente>/didit-webhook-secret` |
| Task do worker | `secretsmanager:GetSecretValue` | ARNs de `kyc/<ambiente>/didit-api-key` e `kyc/<ambiente>/expo-access-token` |
| Task da API e do worker | `ssm:GetParameter` e `ssm:GetParametersByPath` | Caminho `/kyc/<ambiente>/` (já existe da U1) |

Sem curingas, com leitura e escrita em statements separados, conforme a SECURITY-06. A API não lê o token do Expo (o envio é do worker), e o worker não lê o segredo do webhook (não recebe webhook).

## Segredos (Secrets Manager) e parâmetros (SSM)

| Nome | Tipo | Valor ou origem |
|---|---|---|
| `kyc/<ambiente>/didit-api-key` | Secrets Manager | Chave da aplicação da Didit (sandbox no `workshop`, produção na produção). Criada fora do Terraform e carregada por processo de mudança. |
| `kyc/<ambiente>/didit-webhook-secret` | Secrets Manager | Segredo do destino do webhook, com 32 caracteres ou mais |
| `kyc/<ambiente>/expo-access-token` | Secrets Manager | Token de acesso do Expo (opcional, para o push com segurança reforçada) |
| `DIDIT_WORKFLOW_ID` | SSM | UUID do workflow de KYC publicado (sem NFC) |
| `ADAPTER_KYC` | SSM | `real` na AWS. `mock` só em ambientes de teste. |
| `FLAG_KYC_MOCK` | SSM | `true` no `workshop` (FR-09) e `false` em produção |
| `ADAPTER_PUSH` | SSM | `real` |
| `KYC_POLL_*`, `KYC_REVIEW_POLL_LIMIT_HOURS`, `KYC_MOCK_*` | SSM | Valores do Functional Design: 30 s e 30 s no `workshop`, 5 min e 10 min em produção |
| `KYC_RETRY_WAIT_SECONDS` | SSM | 120 no `workshop`. Não existe em produção, onde vale `KYC_RETRY_WAIT_MONTHS=3`. |
| `RATE_LIMIT_KYC_*`, `RATE_LIMIT_PUSH_TOKEN_*`, `RATE_LIMIT_WEBHOOK_*`, `RATE_LIMIT_ACCOUNT_READ_*` | SSM | Valores do NFR Design |
| `DIDIT_BASE_URL` | SSM, opcional | Só para testes. O padrão é `https://verification.didit.me`. |

Os segredos têm criptografia pela chave KMS gerenciada e rotação **manual** (RB-18). Os valores nunca entram no Terraform, no código nem em logs.

## Rede e saída

| Destino | Porta | Origem | Observação |
|---|---|---|---|
| `verification.didit.me` | 443 | API e worker, pelo NAT | Criar sessão e ler a decisão |
| `exp.host` | 443 | Worker, pelo NAT | Enviar push |
| Banco | 5432 | API e worker | Como na U1 |

Os security groups seguem a U1 (saída só 443 e banco). Não há filtro por domínio na saída, porque a U1 não adotou um firewall de rede. O risco de uma credencial enviada a outro destino é tratado no código: `DIDIT_BASE_URL` só aceita `https` e, fora de `local` e `workshop`, só `verification.didit.me`.

## Alarmes e dashboard

Os 9 alarmes do NFR Design da U3 usam as métricas EMF no namespace `KycOnboarding` e publicam no tópico SNS da U1. O módulo `observability` do Terraform da U1b os cria.

| Alarme | Fonte |
|---|---|
| `WebhookRejected`, `InvalidTransition`, `KycResultOverdue`, `KycProviderUnavailable`, `KycProviderAuthFailed`, `PushFailed` | Métricas EMF emitidas pela aplicação |
| Erros 5xx do webhook | **Filtro de métrica** nos logs estruturados da API: linhas `request completed` com `route = /v1/webhooks/didit` e `status >= 500`, contadas contra o total da rota. O ALB não separa métricas por caminho. |
| Rotinas paradas | `JobRun{Job=...,Outcome=OK}` das rotinas 2004 e 2006 |

O dashboard ganha a seção "KYC" (funil, decisões por origem, tempo até a decisão e falhas do provedor). As métricas não levam conta, CPF nem token.

## Aplicativo (fora da AWS)

| Item | Detalhe |
|---|---|
| Projeto do Expo (EAS) | Necessário para o `projectId` do token de push. Entra em `extra.eas.projectId` do `app.json`. |
| iOS | Conta Apple Developer e a chave APNs configurada no projeto do Expo. O simulador não recebe push remoto do Expo. |
| Android | Projeto do Firebase com a credencial FCM v1 (conta de serviço) no projeto do Expo. |
| Credenciais de push | Ficam no Expo, nunca no repositório nem no AWS Secrets Manager |
| Didit | Aplicação de sandbox para o `workshop` e outra, separada, para produção, cada uma com a própria chave, segredo e workflow |
| Dev client | Novo build com `expo-notifications`, `expo-device` e `expo-camera` (U3 NFR Requirements) |

## Itens para a lista da U1b

- Criar os três segredos e carregar os valores pelo processo de mudança (a API key e o segredo do webhook vêm da Didit).
- Comportamento e origin request policy do CloudFront para `/v1/webhooks/didit`, tratamento do WAF para o corpo grande e regra de taxa do caminho.
- Permissões da role `kyc_app` da tabela acima e a coluna de `accounts` liberada para `UPDATE`.
- Filtro de métrica para o 5xx do webhook e os 9 alarmes novos.
- Cadastrar a URL do webhook no destino da Didit, com o evento `status.updated`, e carregar o segredo.
- **Varredura de segredos no pipeline** (Gitleaks, fixada por SHA), adiada pelo usuário na U3.
- Teste de ponta a ponta com o evento de teste da Didit passando por CloudFront, WAF e ALB.

## Custo adicional estimado

| Item | Custo |
|---|---|
| Didit | Sandbox sem custo. Em produção, cerca de US$ 0,33 por validação completa (documento, prova de vida, face match e análise de dispositivo e IP), segundo o preço público da Didit em 2026-11, a confirmar no contrato. |
| Expo Push | Sem custo |
| Secrets Manager | 3 segredos novos, na tabela de preços por segredo por mês da AWS (a confirmar na U1b) |
| CloudWatch | 9 alarmes e as métricas EMF novas, na faixa de preço padrão |
| NAT e demais | Sem custo novo. Usa o NAT, o RDS e o ECS da U1. |

## Conformidade das extensões

| Regra | Situação |
|---|---|
| SECURITY-01, 02 | Mesma base da U1: RDS criptografado, TLS e logs do ALB. Nada novo na U3. |
| SECURITY-06 | Roles com privilégio mínimo: segredos separados por task, `UPDATE` de `accounts` só nas colunas necessárias, histórico só com `INSERT`. |
| SECURITY-07 | Rede negada por padrão. A única entrada nova é o caminho do webhook pelo mesmo CloudFront, WAF e ALB. Saída só 443. |
| SECURITY-12 | Credenciais no Secrets Manager, sem valor no Terraform, no código ou no app. Troca manual documentada (RB-18). |
| SECURITY-14 | 9 alarmes novos ligados ao SNS. |
| RESILIENCY-05, 07 | Métricas, alarmes e dashboard, com alarme de rotina parada. |
| RESILIENCY-09 | A U3 não muda o dimensionamento: o volume assumido cabe nas 2 a 4 tasks da U1. A cota da Didit de 600 criações de sessão por minuto por chave está acima do limite de 5 por hora por conta. |
| RESILIENCY-11 | Sem recurso novo de estado: tudo fica no RDS Multi-AZ da U1. |
