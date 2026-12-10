# Operação: complemento da U3

Este documento complementa o `u1-plataforma/nfr-design/operations-processes.md` (processos de mudança e de incidentes, runbooks RB-01 a RB-07 e testes RT-01 a RT-08) e o `u2-cadastro/nfr-design/operations-addendum.md` (RB-08 a RB-12 e RT-09 a RT-11).

## Runbooks novos

### RB-13: Webhooks rejeitados (`WebhookRejected`)
1. Ver no log o motivo mais frequente (`STALE_TIMESTAMP`, `INVALID_SIGNATURE` ou `INVALID_BODY`) e a origem. As linhas são amostradas, então use também a métrica.
2. **Motivo `INVALID_SIGNATURE` para toda a Didit depois de uma troca:** o segredo do destino não confere com o `DIDIT_WEBHOOK_SECRET`. Conferir o segredo (RB-18).
3. **`STALE_TIMESTAMP` em massa:** o relógio do servidor está errado ou a Didit está repetindo eventos antigos. Conferir o relógio das tasks.
4. **Origem concentrada e assinatura inválida:** tentativa de forjar eventos. Criar regra de bloqueio por IP no WAF, pelo processo de mudança, e abrir um incidente de segurança.
5. Lembrar que a rejeição não muda nenhum status. O efeito é só o resultado atrasado, que a consulta periódica cobre.

### RB-14: Transição proibida (`InvalidTransition`)
1. Ler no log o `session_id` mascarado e a transição recusada (`from` e `to`).
2. Casos esperados: um analista corrigiu uma decisão na Console da Didit (por exemplo, `Declined` para `Approved`), ou um webhook de uma sessão já resolvida chegou com outro resultado.
3. **A conta não muda** (R-STS-03). Se a correção for legítima, escalar para o processo de mudança de dados de conta, fora do escopo do workshop. Se não houve ação do analista, tratar como suspeita de fraude (RB-13).

### RB-15: Resultado atrasado (`KycResultOverdue`)
1. Identificar a sessão pelo log (`session_id` mascarado). A consulta periódica desistiu depois de 24 horas, ou de 7 dias para `EM_ANALISE`.
2. Procurar a sessão na Console da Didit e ver o status real.
3. Se a Didit tem decisão e o backend não: verificar o webhook (RB-13) e a consulta (RB-16) e aplicar o resultado pelo processo de mudança.
4. Se a sessão ainda está em andamento na Didit: a pessoa pode usar "Validar de novo" no app, sem gastar tentativa.
5. Para `EM_ANALISE`, ver se o analista da Didit terminou a revisão.

### RB-16: Didit indisponível (`KycProviderUnavailable`)
1. Ver a página de status da Didit e o log do breaker (`KYC_PROVIDER_CIRCUIT_OPEN`).
2. **Efeito:** o início de validação responde `503`, a pessoa vê "tente mais tarde", e as contas existentes continuam como estão. A consulta periódica pula as execuções.
3. Com a Didit de volta, o breaker testa sozinho depois de 30 segundos. Conferir que a métrica volta ao normal e que a consulta processa as sessões acumuladas.
4. Se passar de 24 horas, avisar o produto, porque as sessões acumuladas vão estourar o limite da consulta.

### RB-17: Credencial da Didit recusada (`KycProviderAuthFailed`)
1. Conferir o status HTTP no log (`401` ou `403` indicam chave inválida ou revogada, `402` indica saldo ou plano).
2. Conferir no console da Didit se a chave existe e tem as permissões de criar sessão e ler sessões (`read:sessions`).
3. Se a chave foi revogada ou venceu: gerar uma nova e trocar pelo RB-18. Se faltou crédito, resolver a cobrança.
4. **Efeito até corrigir:** ninguém consegue iniciar a validação, e o alarme continua. Priorizar (SEV2).

### RB-18: Troca de credenciais da Didit
- **Segredo do webhook:**
  1. No destino do webhook, gerar o novo segredo. A Didit passa a mandar também os cabeçalhos `-Previous` (assinados com o segredo antigo) pela janela de troca.
  2. Atualizar o `DIDIT_WEBHOOK_SECRET` no Secrets Manager (ou no `.env` no local), pelo processo de mudança.
  3. Reiniciar a API. Conferir `WebhookRejected` sem aumento e um evento de teste com resposta `200`.
- **API key:**
  1. Criar a chave nova com as permissões necessárias.
  2. Atualizar o `DIDIT_API_KEY` no Secrets Manager e reiniciar a API e o worker.
  3. Conferir o início de sessão e a consulta periódica. Só então revogar a chave antiga.
- **Credencial vazada:** trocar na hora e abrir um incidente.

## Cenários de teste de resiliência novos (executados em Operations)

| ID | Cenário | Como provocar | Resultado esperado |
|---|---|---|---|
| RT-12 | Didit fora do ar | Bloquear a saída para `verification.didit.me` ou usar o servidor falso com erro `503` | Depois de 5 falhas o breaker abre, o início de validação responde `503` em menos de 1 s e o alarme dispara em 5 minutos. Com a Didit de volta, tudo normaliza sem ação manual. |
| RT-13 | Credencial da Didit inválida | Trocar o `DIDIT_API_KEY` por um valor inválido em ambiente de teste | `KycProviderAuthFailed` dispara em 5 minutos, o breaker **não** abre, e a pessoa vê a mensagem de "tente mais tarde" |
| RT-14 | Expo Push fora do ar | Bloquear a saída para `exp.host` | O status muda e fica correto, o outbox repete com recuo, e o app mostra o resultado na abertura. Depois de 10 tentativas, o evento fica `FALHOU` e o alarme de push avisa. |
| RT-15 | Webhook repetido e atrasado | Enviar o mesmo evento duas vezes, e outro com `X-Timestamp` de 10 minutos atrás | O repetido devolve `200` sem nova transição, e o atrasado devolve `401` sem mudar nada e conta em `WebhookRejected` |
| RT-16 | Worker encerrado no meio da consulta | Encerrar a task do worker durante a `KycReconciliationJob` | A trava é liberada com a conexão. A outra task assume na próxima execução, e nenhuma sessão fica com estado meio aplicado, porque cada sessão é uma transação |
