# Operação: complemento da U4
Este documento complementa o `u1-plataforma/nfr-design/operations-processes.md` (processos de mudança e de incidentes, RB-01 a RB-07 e RT-01 a RT-08), o complemento da U2 (RB-08 a RB-12 e RT-09 a RT-11) e o da U3 (RB-13 a RB-18 e RT-12 a RT-16).
## Runbooks novos
### RB-19: Falhas de login em massa (`LoginFailed`)
1. Ver no log o `subject` (8 caracteres da chave) e o `clientIp` mais frequentes. Um `subject` dominante indica ataque a um CPF. Muitos `subject` de um IP indicam varredura.
2. Lembrar que cada CPF já está limitado pelo bloqueio progressivo (15 min a 24 h) e que cada IP está limitado a 20 logins por minuto e a 100 CPFs por hora. O sistema se defende sozinho.
3. Se for varredura de um IP ou de uma faixa, criar a regra de bloqueio no WAF pelo processo de mudança.
4. Se a taxa de falha subiu para todos (muitos IPs, muitos `subject` e senhas certas sendo recusadas), suspeitar de problema no Cognito ou de configuração (por exemplo, `PreventUserExistenceErrors` ou o app client trocados) e ir ao RB-23.
### RB-20: Muitos bloqueios (`LoginLocked`)
1. Ver o nível (`Level`) predominante e o `clientIp` nos logs. Bloqueios em níveis baixos de muitos CPFs indicam tentativa de varredura. Níveis altos de poucos CPFs indicam alguém insistindo ou um aparelho com senha antiga salva.
2. **Bloqueio proposital de terceiro:** o bloqueio acaba sozinho em até 24 horas, e a sessão já aberta da pessoa continua válida. Não há desbloqueio manual no escopo do workshop. Se o produto exigir, é uma mudança de dados pelo processo de mudança (apagar a linha do `cpf_key`), que a equipe só faz com a identidade da pessoa confirmada.
3. Conferir se um release recente do app passou a enviar tentativas repetidas (laço de login).
### RB-21: Reuso de refresh token (`RefreshReuseDetected`)
1. Tratar como incidente de segurança (SEV2). Pegar no log o `account_id`, o `family_id` e a hora.
2. A família já foi revogada pelo backend: o token vazado e o token da pessoa legítima não renovam mais. A pessoa precisa entrar de novo com CPF e senha.
3. Verificar se houve várias ocorrências para contas diferentes (vazamento do armazenamento do app ou de logs) e, nesse caso, abrir o incidente do processo da U1.
4. Conferir se a ocorrência foi falso positivo: dois aparelhos com o mesmo token só existem se o aparelho foi clonado ou restaurado de backup. A tolerância de 12 s cobre a repetição normal do app.
5. Se for suspeita de que o token vazou, orientar a pessoa a trocar a senha (fora do escopo do app, por atendimento).
### RB-22: Falha de revogação no logout (`LogoutRevokeFailed`)
1. Ver o motivo no log (Cognito indisponível, breaker aberto ou erro de banco).
2. **Efeito:** o aparelho já apagou os tokens e a pessoa saiu. O refresh token fica válido no servidor até expirar (no máximo 7 dias) e só serve a quem o tiver.
3. Se o Cognito voltou, nenhuma ação é necessária. Para forçar a revogação de uma conta, usar o processo de mudança (revogar as famílias da conta).
### RB-23: Cognito fora do ar no login (`503` em login e renovação)
1. Ver a métrica `IdentityProviderUnavailable` (U2) e o log do breaker.
2. **Efeito:** ninguém consegue entrar nem renovar. Quem tem access token válido continua usando o app por até 15 minutos. A reserva da tentativa é devolvida, então ninguém é bloqueado por causa disso (`LoginReservationReleased` sobe).
3. Com o Cognito de volta, o breaker testa sozinho. Conferir que `LoginSucceeded` volta ao normal.
4. Se passar de 15 minutos, as pessoas com sessão aberta perdem o acesso até o Cognito voltar. Avisar o produto.
## Cenários de resiliência e de segurança (executados em Operations)
| ID | Cenário | Como provocar | Resultado esperado |
|---|---|---|---|
| RT-17 | Cognito fora do ar no login, na renovação e no logout | Bloquear a saída para o Cognito ou usar o cliente falso com erro `503` | Login e renovação respondem `503 PROVIDER_UNAVAILABLE` em até 15 s e depois do breaker em menos de 1 s. **Ninguém é bloqueado** (`LoginReservationReleased` sobe e o nível do bloqueio não muda). O logout apaga os tokens do aparelho do mesmo jeito. Com o Cognito de volta, tudo normaliza sem ação manual. |
| RT-18 | Task encerrada entre a reserva e a resposta | Encerrar a task do API depois da T1 e antes da resposta | A tentativa fica contada (falha fechada). O estado do bloqueio fica consistente e a próxima tentativa na outra task segue a contagem. |
| RT-19 | 4 tasks com 10 tentativas paralelas do mesmo CPF | Disparar 10 logins com senha errada ao mesmo tempo contra um CPF, com 4 tasks | O Cognito recebe no máximo 3 chamadas, as demais respondem `429 LOGIN_LOCKED` com o mesmo `retryAt`, e o nível sobe uma vez. |
| RT-20 | Reuso de refresh token | Renovar com o token A, esperar mais de 12 s e usar o token A de novo | Resposta `401`, a família é revogada (o token novo também deixa de renovar), `RefreshReuseDetected` sai e o alarme dispara em 5 minutos. Repetir o token A dentro de 10 s devolve um par válido e não gera o alarme. |
| RT-21 | CPF com e sem conta | Medir 200 logins com senha errada para um CPF com conta e 200 para um CPF sem conta contra o Cognito, com o piso de 600 ms | Mesmo status, corpo e cabeçalhos, e diferença de mediana de tempo abaixo de 50 ms. Se passar, subir `LOGIN_FAILURE_MIN_MS` e repetir. |
