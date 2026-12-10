# NFR Requirements Plan: U3 KYC e notificação

**Base:** o Functional Design aprovado (`aidlc-docs/construction/u3-kyc/functional-design/`), os requisitos não funcionais globais (`requirements.md`) e os NFRs da U1 e da U2, que continuam valendo e não são repetidos.

**O que a U3 traz de novo para os requisitos não funcionais:**
- duas integrações externas com dados sensíveis ou de terceiros: a Didit (biometria) e o Expo Push
- um endpoint público autenticado por HMAC (o webhook)
- duas rotinas no worker (consulta periódica e mock) e um consumidor do outbox
- polling do app a cada 5 segundos na tela de espera
- três módulos nativos novos no app (`expo-notifications`, `expo-device` e `expo-camera`)

As perguntas abaixo fecham o que falta. Cada uma indica a opção que recomendo. No fim, a seção "Decisões que tomei sem perguntar" lista o que vou adotar se você não discordar.

## Perguntas

## Question 1
Quais metas de desempenho valem para as rotas da U3? A base da U1 é p95 abaixo de 500 ms e p99 abaixo de 2 s.

A) Metas por rota:
- `GET /v1/accounts/me`: p95 abaixo de 300 ms (o app chama a cada 5 segundos na espera)
- `POST /v1/webhooks/didit`: p95 abaixo de 1 s, já com a transação (a Didit espera uma resposta `2xx` rápida)
- `POST /v1/kyc/sessions`: p95 abaixo de 4 s, porque inclui a chamada à Didit
- demais rotas (aviso de conclusão, nova tentativa e token de push): a base da U1
- uma execução da `KycReconciliationJob` com 50 sessões: abaixo de 60 segundos

B) Só a base da U1 para todas as rotas, com a exceção do início de sessão (p95 abaixo de 4 s)

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A rota de status é a mais chamada e merece meta própria, e as metas do webhook e da consulta previnem repetições da Didit e execuções que não terminam.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 2
O webhook é processado de forma síncrona ou assíncrona?

A) **Síncrona.** A requisição valida, grava a decisão numa transação (conta, histórico, sessão e outbox) e só então responde `200`. Se a gravação falhar, responde `500` e a Didit repete. Não há perda de evento, e o resultado já está no banco quando a Didit recebe a resposta.

B) **Assíncrona.** A requisição valida a assinatura, guarda o evento bruto numa fila (tabela ou SQS) e responde `200` logo. Um consumidor aplica a decisão depois. A resposta é mais rápida, mas há mais uma peça, uma tabela com o corpo do evento (dado a proteger e limpar) e um atraso entre o webhook e o status.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O volume é pequeno (menos de 10 requisições por segundo), a transação é curta, e a consulta periódica já cobre a falha do caminho.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 3
Quais timeouts, repetições e circuit breakers valem para as chamadas externas (RESILIENCY-10)?

A) Adoto o conjunto abaixo, com os valores configuráveis:

| Chamada | Timeout | Repetição | Circuit breaker |
|---|---|---|---|
| Didit, criar sessão | 8 s | nenhuma (não é idempotente, a pessoa toca de novo) | abre com 5 falhas em 60 s, tenta de novo depois de 30 s |
| Didit, ler a decisão | 8 s | até 2, com recuo exponencial e variação aleatória | o mesmo breaker da Didit |
| Expo Push, enviar | 5 s | pelo outbox da U1 (até 10 tentativas com recuo) | abre com 5 falhas em 60 s |
| Banco | política da U1 | | |

Quando o breaker da Didit abre, a rota de início de sessão devolve `503 PROVIDER_UNAVAILABLE`, a consulta periódica pula a execução, e sai o alarme.

B) Valores mais longos (timeout de 15 s na Didit), para tolerar lentidão do provedor, com o mesmo restante

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Dá uma resposta ao usuário em poucos segundos e usa o mesmo desenho da Pwned Passwords e do Cognito da U2.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 4
Por quanto tempo o backend guarda as sessões de KYC e os eventos processados? (LGPD, NFR-SEC-01)

A) As sessões (`kyc_sessions`) ficam enquanto a conta existir, como trilha de auditoria. Elas guardam só identificadores, status e datas. Os eventos processados (`kyc_processed_events`) são apagados depois de 90 dias pelo worker. O token de push sai junto com a conta. O histórico de status continua imutável.

B) Apagar também as sessões `ENCERRADA` e `SUBSTITUIDA` depois de 90 dias, mantendo só as `RESOLVIDA`

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Os dados são mínimos, e um auditor pode precisar reconstruir qual sessão levou a cada decisão.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 5
O webhook ganha proteção de rede além do HMAC?

A) Só o HMAC com timestamp, o limite de 600 por minuto por origem e o corpo de até 1 MB. Sem lista de IPs.

B) Também uma lista de IPs permitidos da Didit no WAF (U1b). Exige manter a lista quando a Didit mudar os endereços, e um IP novo não cadastrado derruba o recebimento até a correção.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A assinatura é o controle principal e não depende de endereço. A lista de IPs pode entrar como defesa adicional na U1b, se a Didit publicar os endereços de forma estável.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 6
Como são trocadas as credenciais da Didit (SECURITY-12)?

A) Manualmente, pelo processo de mudança:
- **Segredo do webhook:** gera o novo segredo no destino do webhook, atualiza o segredo no Secrets Manager (ou no `.env`) e reinicia. Durante a janela de troca, a Didit manda também o cabeçalho `-Previous`, e a conferência aceita os dois.
- **API key:** cria uma chave nova, atualiza o segredo, reinicia e só então revoga a antiga.
- Uma credencial vazada é trocada na hora, e o incidente segue o processo da U1.

B) Rotação automática pelo Secrets Manager, com uma função de rotação

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A rotação automática exige que a Didit exponha uma API para criar e revogar chaves, e o ganho não compensa no workshop.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 7
O backend ganha dependências novas?

A) Nenhuma. Usa `fetch` e `node:crypto` nativos, o `cockatiel` que já existe, uma função própria de JSON canônico e outra de soma de meses (as duas com testes de propriedades). Os testes sobem servidores `node:http` falsos da Didit e do Expo.

B) Adiciona `expo-server-sdk` (envio do push) e `date-fns` (soma de meses)

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. As duas peças próprias são pequenas e ficam sob teste de propriedades, e cada dependência a menos reduz a superfície de cadeia de suprimentos (SECURITY-10).

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 8
Quais pacotes nativos o app ganha? As versões são as do Expo SDK 58 (`bundledNativeModules`): `expo-notifications` ~58.1.11, `expo-device` ~58.0.5 e `expo-camera` ~58.0.14.

A) Os três. O `expo-camera` serve só para pedir a permissão de câmera antes do SDK e mostrar a explicação com o atalho para as configurações (KYC-02).

B) Só `expo-notifications` e `expo-device`. O SDK da Didit pede a câmera por conta própria, e o app trata o erro de câmera negada que ele devolver. Menos um módulo nativo e menos um plugin, mas a explicação depende do erro que o SDK devolve (não confirmado).

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O comportamento é determinístico e testável sem depender do que o SDK devolve em cada plataforma.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 9
Como se valida o contrato com a Didit real, já que você tem as credenciais do sandbox e o webhook real só existe com a U1b?

A) Testes automáticos com um servidor falso da Didit e com vetores de assinatura gerados pelo algoritmo documentado, mais um **script manual de fumaça** (`npm run kyc:smoke`, fora do CI): cria uma sessão no sandbox com as credenciais do `.env`, lê a decisão e mostra o status (sem imprimir chave nem token). Confere o formato real das respostas na Code Generation.

B) Só os testes automáticos com o servidor falso. A integração real fica para o Build and Test.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O script confere cedo, e sem custo, se o corpo de criação e a leitura da decisão estão corretos, que são os pontos que o Functional Design deixou para confirmar.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Question 10
Qual volume a U3 deve suportar? A U1 assumiu dezenas de pessoas e menos de 10 requisições por segundo. O polling da tela de espera soma 1 requisição a cada 5 segundos por pessoa esperando.

A) Mantém o volume da U1, com até 50 pessoas esperando ao mesmo tempo (10 requisições por segundo só de polling). A rota `GET /v1/accounts/me` ganha um limite de 120 por minuto por conta, para conter abuso. Acima disso, o app mostra a mensagem de excesso de tentativas.

B) Dimensionar para 500 pessoas esperando ao mesmo tempo (100 requisições por segundo de polling), com cache curto do status no servidor

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Está de acordo com o escopo de workshop e com a capacidade de 2 a 4 tasks da U1. A B pede cache e novos números de capacidade.

[Answer]: A (resposta no chat: "Siga a recomendação para todas")

## Decisões que tomei sem perguntar

Se discordar de alguma, avise antes de aprovar os requisitos.

1. **Logs (SECURITY-03):** a lista de campos ocultos do logger ganha `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET`, `x-signature`, `x-signature-v2` (e as variantes `-previous`), `session_token`, `x-api-key` e o token do Expo (mascarado). O corpo do webhook nunca é logado.
2. **Webhook sem autenticação de usuário (SECURITY-08):** a rota é marcada como pública com o motivo "autenticada por HMAC da Didit", como a U1 exige. A comparação usa `timingSafeEqual`, e o tamanho do corpo desta rota é 1 MB.
3. **Alarmes (SECURITY-14, RESILIENCY-05):** `WebhookRejected`, `InvalidTransition`, `KycResultOverdue`, `KycProviderUnavailable` (breaker aberto), `PushFailed` (taxa) e `IdentityOrphaned` (já existe). Os limites e os destinos ficam no NFR Design.
4. **Dados pessoais (LGPD):** as imagens e a biometria ficam só com a Didit. A U3 não guarda `decision`, avisos nem imagens. O token de push é tratado como dado pessoal indireto: mascarado em log, fora do outbox e apagado com a conta e no logout.
5. **Fluxos internacionais (NFR-SEC-14):** a Didit e o Expo continuam como fluxos internacionais a confirmar com o jurídico antes de produção. A U3 não altera isso.
6. **Mock (NFR-SEC-12):** `ADAPTER_KYC=mock` e `FLAG_KYC_MOCK=true` entram na mesma trava de produção. A API e o worker registram os mocks ativos na inicialização.
7. **Testes baseados em propriedades:** fast-check, com seed registrada, para os 7 candidatos do Functional Design: máquina de estados, idempotência, mapa do mock, contador de tentativas, soma de meses, assinatura e `nextStep`.
8. **Cobertura:** 80% de linhas em cada workspace, como na U1 e na U2. A integração com PostgreSQL cobre: webhook com o banco, consulta periódica, nova tentativa concorrente, sessão ativa única e consumidor do outbox.
9. **Automação de interface (NFR-TST-07):** o Appium cobre os cenários da U3 com `ADAPTER_KYC=mock` (CPF 0 a 4, 5 a 7 e 8 e 9), no iOS agora e no Android pela CI. A câmera e o SDK nativo ficam no e2e manual em aparelho.
10. **Usabilidade:** mesmas regras da U1 e da U2 (rótulos, mensagens lidas por leitor de tela, áreas de toque de pelo menos 44 pontos, fonte do sistema) nas telas novas. As datas aparecem no formato pt-BR.
11. **Disponibilidade:** a meta é a da U1 (99,9%). Uma queda do webhook ou da Didit degrada o frescor do resultado, e não a corretude: a consulta periódica cobre o webhook perdido, e a pessoa pode repetir o início da validação.
12. **Resiliência da rotina:** as rotinas usam o advisory lock e o timeout da U1. Uma execução que passa do tempo é cancelada e a trava é liberada.

## Passos do plano

- [x] Step 1: analisar o Functional Design aprovado e os NFRs herdados da U1 e da U2
- [x] Step 2: gerar as perguntas e as decisões assumidas
- [x] Step 3: coletar as respostas e resolver ambiguidades
- [x] Step 4: gerar `nfr-requirements.md` (segurança, desempenho, confiabilidade, manutenibilidade e usabilidade da U3)
- [x] Step 5: gerar `tech-stack-decisions.md`
- [x] Step 6: apresentar a mensagem de conclusão e aguardar a aprovação
