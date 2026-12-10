# Operação: complemento da U2

Este documento complementa o `u1-plataforma/nfr-design/operations-processes.md`, que traz os processos de mudança e de incidentes, os runbooks RB-01 a RB-07 e os testes RT-01 a RT-08.

## Runbooks novos

### RB-08: Usuário órfão no Cognito (`IDENTITY_ORPHANED`)
1. Ler no log o `accountId` da intenção. Não há dados pessoais no log.
2. Confirmar que não existe conta com esse `accountId`.
3. Ver o erro da rotina (`lastError` do `JobRun` do `IdentityReconcileJob`), que em geral é permissão IAM ou Cognito indisponível.
4. Corrigir a causa. A rotina tenta de novo a cada 5 minutos.
5. Se for preciso apagar à mão, usar `AdminDeleteUser` com o `accountId`, pelo processo de mudança, e apagar a intenção.

### RB-09: Pwned Passwords indisponível
- **Efeito:** o cadastro continua sem a checagem de senha vazada. É um risco aceito na U1b (pergunta 6).
- **Ação:** acompanhar a página de status do serviço. Se a indisponibilidade passar de 24 horas, avaliar com segurança se o cadastro deve ser suspenso.

### RB-10: Pico de enumeração de CPF
1. Ver no dashboard a métrica `RateLimited{Limit=cpf-distinct:ip}` e os bloqueios do WAF.
2. Se houver uma origem concentrada, criar uma regra de bloqueio por IP no WAF, pelo processo de mudança.
3. Se o ataque for distribuído, reduzir o limite R-RL-02 por configuração e avaliar a opção B da pergunta 4 do Functional Design da U2 (não revelar CPF cadastrado).

### RB-11: Limpeza de rascunhos parada
- **Efeito:** dados pessoais de rascunhos vencidos continuam no banco, o que é uma pendência de LGPD.
- **Ação:** ver o `lastError` do `DraftCleanupJob`, corrigir a causa e confirmar a próxima execução com `Outcome=OK`.

### RB-12: Troca de um pepper (`PHONE_CODE_PEPPER` ou `RATE_LIMIT_PEPPER`)
1. Gerar 32 bytes aleatórios e gravar a nova versão no Secrets Manager, pelo processo de mudança.
2. Fazer um novo deploy da API e do worker.
3. Efeito esperado:
   - `PHONE_CODE_PEPPER`: os códigos pendentes deixam de valer, e a pessoa pede outro.
   - `RATE_LIMIT_PEPPER`: as janelas de contagem recomeçam do zero.

## Cenários de teste de resiliência novos (executados em Operations)

| ID | Cenário | Como provocar | Resultado esperado |
|---|---|---|---|
| RT-09 | Task cai entre criar o usuário no Cognito e gravar a conta | Encerrar o processo depois do passo 2 da criação, em ambiente de teste | O `IdentityReconcileJob` apaga o usuário em até 20 minutos e nenhuma conta fica criada pela metade |
| RT-10 | Pwned Passwords indisponível | Bloquear a saída para `api.pwnedpasswords.com` | Depois de 5 falhas o breaker abre, o cadastro segue em menos de 3 s e o alarme dispara em 10 minutos |
| RT-11 | Mesmo CPF em duas criações simultâneas | Duas requisições ao mesmo tempo com rascunhos de mesmo CPF | Uma conta é criada, a outra recebe `409`, e o usuário extra do Cognito é removido |
