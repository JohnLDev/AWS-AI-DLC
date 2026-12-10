# Requisitos não funcionais: U3 KYC e notificação

Decisões do `u3-kyc-nfr-requirements-plan.md`: o usuário aceitou as 10 recomendações (todas as respostas foram A) e as 12 decisões assumidas. Os requisitos da U1 e da U2 continuam valendo e não são repetidos aqui. As regras `R-xxx` estão em `u3-kyc/functional-design/business-rules.md`.

## Segurança e LGPD

| ID | Requisito | Regra |
|---|---|---|
| U3-NFR-SEG-01 | **Webhook autenticado por HMAC.** A rota `POST /v1/webhooks/didit` é pública, com o motivo "autenticada por HMAC da Didit". A assinatura é conferida em tempo constante (`timingSafeEqual`, com o tamanho verificado antes), junto com o `X-Timestamp` dentro de 300 s. O corpo bruto desta rota é limitado a 1 MB. O corpo, a assinatura e o segredo nunca vão para log. | SECURITY-08, SECURITY-05, SECURITY-12 |
| U3-NFR-SEG-02 | **Sem proteção de rede adicional no webhook.** A defesa é a assinatura, o limite de 600 por minuto por origem e o limite de corpo. Uma lista de IPs da Didit no WAF fica como defesa adicional possível na U1b, se a Didit publicar os endereços de forma estável. | SECURITY-11, SECURITY-07 |
| U3-NFR-SEG-03 | **Credenciais da Didit** (`DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET`) ficam no Secrets Manager na AWS e em `services/backend/.env` no ambiente local (ignorado pelo Git e pelo Docker). O `DIDIT_WORKFLOW_ID` fica no SSM. Nenhuma credencial vai para o código, a IaC, o app (nada de `EXPO_PUBLIC_`) ou o `.env.example`, que traz só os nomes. A API não inicia com `ADAPTER_KYC=real` sem as três variáveis, nem com o segredo do webhook abaixo de 32 caracteres. | SECURITY-12, SECURITY-15 |
| U3-NFR-SEG-04 | **Troca de credenciais manual**, pelo processo de mudança. O segredo do webhook usa a janela de troca da Didit (o cabeçalho `-Previous` é aceito). A API key é trocada criando a nova chave, atualizando o segredo, reiniciando e só então revogando a antiga. Credencial vazada é trocada na hora, e o incidente segue o processo da U1. Não há rotação automática. | SECURITY-12 |
| U3-NFR-SEG-05 | **Campos ocultos nos logs.** A lista do logger ganha `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET`, `x-api-key`, `x-signature`, `x-signature-v2` (e as variantes `-previous`), `session_token`, `sessionToken` e o token do Expo (mascarado). O `provider_session_id` aparece mascarado. O corpo do webhook nunca é logado. | SECURITY-03 |
| U3-NFR-SEG-06 | **Minimização (LGPD).** O backend não guarda imagens, biometria, o objeto `decision` nem os avisos de recusa da Didit. Guarda só o status final, os identificadores da sessão e do evento e as datas (R-DAT-01). O token de push é dado pessoal indireto: mascarado em log, fora do outbox e apagado com a conta e no logout. | LGPD, NFR-SEC-01 |
| U3-NFR-SEG-07 | **Retenção.** As sessões de KYC (`kyc_sessions`) ficam enquanto a conta existir, como trilha de auditoria. Os eventos processados (`kyc_processed_events`) são apagados pelo worker depois de 90 dias. O histórico de status continua imutável. | LGPD, SECURITY-13 |
| U3-NFR-SEG-08 | **Autorização (IDOR).** Toda rota autenticada usa só a conta do token. Nenhuma rota recebe o identificador da conta pela URL. Um `accountId` no corpo só é conferido, e a diferença devolve `403` sem efeito. Eventos da Didit são ligados à conta pela sessão e pelo `vendor_data`, e a divergência é recusada e registrada. | SECURITY-08 |
| U3-NFR-SEG-09 | **Máquina de estados à prova de abuso.** Transições proibidas, inclusive a correção manual de decisão pela Console da Didit, são recusadas, registradas e geram alarme. A nova tentativa só pelo backend, com prazo e limite verificados a cada chamada. | SECURITY-11, SECURITY-13 |
| U3-NFR-SEG-10 | **Mock.** `ADAPTER_KYC=mock` e `FLAG_KYC_MOCK=true` ficam desligados por padrão, entram na trava de mocks da U1 e aparecem no log de inicialização. `KYC_RETRY_WAIT_SECONDS` só é aceita em `local` e `workshop`. | NFR-SEC-12, SECURITY-15 |
| U3-NFR-SEG-11 | **Limites de taxa** (R-RL): início de sessão, aviso de conclusão, token de push e nova tentativa por conta, o webhook por origem e `GET /v1/accounts/me` com 120 por minuto por conta. Todos configuráveis por ambiente, com a métrica `RateLimited` por nome do limite. | SECURITY-11 |
| U3-NFR-SEG-12 | **Alarmes.** Métricas com alarme: `WebhookRejected`, `InvalidTransition`, `KycResultOverdue`, `KycProviderUnavailable` (breaker aberto), `PushFailed` (taxa) e `IdentityOrphaned` (da U2). Os limites e os destinos são definidos no NFR Design. | SECURITY-14 |
| U3-NFR-SEG-13 | **Fluxos internacionais.** A Didit (biometria) e o Expo Push continuam como fluxos a confirmar com o jurídico antes de produção (NFR-SEC-14). A U3 não os altera: o push não leva dado pessoal e a Didit guarda a biometria. | LGPD, NFR-SEC-14 |
| U3-NFR-SEG-14 | **Cadeia de suprimentos.** Sem dependência nova no backend. No app, três módulos oficiais do Expo SDK 58 com versão fixada. O plugin Android da Didit (branch `main` do repositório Maven da Didit) continua como risco registrado em NFR-SEC-08. A varredura de segredos no pipeline fica na U1b. | SECURITY-10 |

## Desempenho

| ID | Requisito | Meta |
|---|---|---|
| U3-NFR-DES-01 | `GET /v1/accounts/me` | p95 abaixo de 300 ms (o app chama a cada 5 segundos na espera) |
| U3-NFR-DES-02 | `POST /v1/webhooks/didit`, já com a transação | p95 abaixo de 1 s |
| U3-NFR-DES-03 | `POST /v1/kyc/sessions`, com a chamada à Didit | p95 abaixo de 4 s |
| U3-NFR-DES-04 | Aviso de conclusão, nova tentativa e token de push | Base da U1: p95 abaixo de 500 ms e p99 abaixo de 2 s |
| U3-NFR-DES-05 | Uma execução da `KycReconciliationJob` com 50 sessões | Abaixo de 60 segundos. O timeout da rotina (U1) cancela execuções mais longas. |
| U3-NFR-DES-06 | Volume | Até 50 pessoas esperando o resultado ao mesmo tempo, o que dá cerca de 10 requisições por segundo só de polling, dentro das 2 a 4 tasks da U1 |

## Escalabilidade e disponibilidade

| ID | Requisito | Regra |
|---|---|---|
| U3-NFR-ESC-01 | **Webhook síncrono.** A requisição valida, grava a decisão numa transação (conta, histórico, sessão e outbox) e só então responde `200`. A falha de gravação responde `500` e a Didit repete. Sem fila nem tabela de corpo de evento. | |
| U3-NFR-ESC-02 | **Execução única das rotinas.** `KycReconciliationJob` (trava 2004) e `MockReviewResolverJob` (2005) usam o advisory lock da U1, então mais tasks do worker não aumentam a vazão nem duplicam o trabalho. | |
| U3-NFR-DIS-01 | **Meta de disponibilidade da U1 (99,9%).** Uma queda do webhook ou da Didit degrada o frescor do resultado e não a corretude: a consulta periódica cobre o webhook perdido, e a pessoa pode repetir o início da validação. | NFR-RES-01 |
| U3-NFR-DIS-02 | **Banco.** As gravações da U3 respeitam o pool da U1. A conta é bloqueada com `SELECT ... FOR UPDATE` só durante a transação curta de mudança de status. | U1-NFR-ESC-04 |

## Confiabilidade (RESILIENCY-10)

| ID | Chamada | Timeout | Repetição | Circuit breaker |
|---|---|---|---|---|
| U3-NFR-CON-01 | Didit, criar sessão | 8 s | Nenhuma (não é idempotente, a pessoa toca de novo) | Abre com 5 falhas em 60 s e testa de novo depois de 30 s |
| U3-NFR-CON-02 | Didit, ler a decisão | 8 s | Até 2, com recuo exponencial e variação aleatória | O mesmo breaker da Didit |
| U3-NFR-CON-03 | Expo Push, enviar | 5 s | Pelo outbox da U1 (até 10 tentativas com recuo) | Abre com 5 falhas em 60 s |
| U3-NFR-CON-04 | Banco | Política da U1 | | |

Valores configuráveis por ambiente.

| ID | Requisito | Meta |
|---|---|---|
| U3-NFR-CON-05 | Didit indisponível | O início de sessão responde `503 PROVIDER_UNAVAILABLE`, a conta continua como estava, a consulta periódica pula a execução e sai o alarme. |
| U3-NFR-CON-06 | Falha do push | O status continua correto, o outbox repete, e o app mostra o resultado na próxima abertura (NFR-RES-06). |
| U3-NFR-CON-07 | Webhook repetido e consulta simultânea | Idempotência pelo `event_id` e pela regra de mesmo status (R-WHK-08 e R-STS-02): uma só transição. |
| U3-NFR-CON-08 | Concorrência | Sessão ativa única por conta garantida por índice único parcial. Status mudado com a conta bloqueada. Nova tentativa e início de sessão simultâneos não geram contagem dupla. |
| U3-NFR-CON-09 | Sem resultado depois de 24 horas | A consulta desiste, sai o alarme `KycResultOverdue`, e a pessoa pode validar de novo sem gastar uma das 3 novas tentativas. |

## Manutenibilidade e testes

| ID | Requisito | Meta |
|---|---|---|
| U3-NFR-MAN-01 | Cobertura | 80% de linhas em cada workspace, como na U1 e na U2 |
| U3-NFR-MAN-02 | Testes de propriedades (fast-check, seed registrada) | Máquina de estados (PBT-06), idempotência (PBT-04), mapa do mock (PBT-05), contador de tentativas (PBT-03), soma de meses (PBT-05), assinatura (PBT-02) e `nextStep` |
| U3-NFR-MAN-03 | Testes de contrato da Didit e do Expo | Servidores `node:http` falsos nos testes. A assinatura do webhook é testada com vetores gerados pelo algoritmo documentado (JSON canônico e bytes brutos, cabeçalho e `-Previous`). |
| U3-NFR-MAN-04 | Integração com PostgreSQL | Webhook com o banco, consulta periódica, sessão ativa única, nova tentativa concorrente, consumidor do outbox e apagamento do token de push |
| U3-NFR-MAN-05 | Script de fumaça `npm run kyc:smoke` | Manual e fora do CI. Cria uma sessão no sandbox com as credenciais do `.env`, lê a decisão e mostra o status, sem imprimir chave nem token. Confere na Code Generation o formato real da criação de sessão e da leitura da decisão. |
| U3-NFR-MAN-06 | Automação de interface (NFR-TST-07) | Appium com `ADAPTER_KYC=mock`: CPF 0 a 4 até a tela `home`, 5 a 7 até a tela de negada e 8 e 9 até a análise e o resultado. iOS agora, Android pela CI. A câmera e o SDK nativo ficam no e2e manual em aparelho. |
| U3-NFR-MAN-07 | Validação real da Didit | Resultado real por consulta periódica no sandbox. O webhook real só com a URL pública da U1b, no Build and Test (E2E-01 a E2E-03). |

## Usabilidade

| ID | Requisito | Meta |
|---|---|---|
| U3-NFR-USA-01 | Telas novas | Rótulo de acessibilidade em todo botão e campo, mensagens com `accessibilityRole="alert"`, áreas de toque de pelo menos 44 pontos, fonte do sistema e área segura, como na U2 |
| U3-NFR-USA-02 | Datas | Formato `DD/MM/AAAA` do pt-BR nas telas de tentativa |
| U3-NFR-USA-03 | Espera | A tela atualiza sozinha por 3 minutos e mostra o que a pessoa pode fazer depois (esperar o aviso, voltar mais tarde ou validar de novo) |
| U3-NFR-USA-04 | Permissões | Câmera e notificações têm texto de explicação antes do pedido. Negar a notificação não impede o cadastro, e negar a câmera mostra o atalho para as configurações. |

## Conformidade das extensões neste estágio

| Extensão | Situação |
|---|---|
| Security | Requisitos acima atendem SECURITY-03, 05, 08, 10, 11, 12, 13, 14 e 15 para a U3. SECURITY-01, 02, 06 e 07 dependem da U1b. SECURITY-04 é N/A (sem HTML). |
| Resiliency | RESILIENCY-10 (timeouts, repetições e breakers, com comportamento degradado definido), RESILIENCY-05 (métricas e alarmes) e RESILIENCY-09 (volume e capacidade). Os cenários de teste de resiliência da Didit e do Expo entram no NFR Design e são executados em Operations. |
| PBT | PBT-01 (candidatos identificados), PBT-09 (fast-check) e os requisitos de teste de propriedades acima. Os testes entram na Code Generation. |

Nenhuma regra está bloqueando neste estágio.
