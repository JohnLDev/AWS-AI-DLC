# Processos de operação (propostos)

As propostas abaixo atendem às decisões dos requisitos: um processo leve de gestão de mudanças (RESILIENCY-03, opção B), um processo leve de resposta a incidentes com análise pós-incidente (RESILIENCY-15, opção B) e cenários de teste executados na fase de Operations (RESILIENCY-14, opção C).

---

## 1. Gestão de mudanças (RESILIENCY-03)

| Elemento | Como funciona |
|---|---|
| Registro da mudança | O pull request é o registro. O modelo de PR pede: o que muda, por que muda, risco (baixo, médio ou alto), **nota de rollback** e se há migração de banco. |
| Aprovação | Pelo menos 1 revisão aprovada, de alguém diferente do autor, e CI verde. A branch `main` é protegida e não aceita push direto. |
| Mudanças de alto risco | Migrações, mudanças em IAM ou rede, e mudanças no pipeline pedem 2 aprovações. |
| Implantação | Só pelo pipeline. O deploy para o ambiente `workshop` passa pelo GitHub Environment com revisores obrigatórios. |
| Histórico | Os PRs, os deployments do GitHub e o histórico de deploys do ECS formam a trilha de auditoria (SECURITY-13). |

---

## 2. Resposta a incidentes (RESILIENCY-15)

### Severidades

| Severidade | Exemplo | Resposta esperada |
|---|---|---|
| SEV1 | Cadastro ou login indisponível, banco inacessível, trava de configuração impedindo o início | Agir imediatamente |
| SEV2 | KYC atrasado, outbox parado, breaker da Didit aberto, task abaixo do mínimo | Agir no mesmo dia |
| SEV3 | Latência acima da meta, pico de bloqueios no WAF | Avaliar no próximo dia útil |

### Fluxo

1. **Alarme:** o SNS envia e-mail ao time.
2. **Responsável:** quem está de plantão confirma o recebimento no canal do time. A escala de plantão entre as 4 pessoas é definida pelo time.
3. **Avaliação:** pelo dashboard e pelos logs filtrados pelo ID de correlação.
4. **Mitigação:** pelo runbook do alarme (seção 3).
5. **Comunicação:** status no canal do time no início, a cada mudança e no fim.
6. **Encerramento:** o alarme volta ao normal e o time registra a linha do tempo.

### Análise pós-incidente (Correction of Errors)

- **Quando:** obrigatória para SEV1 e SEV2, em até 5 dias úteis.
- **Conteúdo:**
  - resumo
  - impacto (pessoas afetadas e duração)
  - linha do tempo
  - causa raiz pelos "5 porquês"
  - o que funcionou
  - ações corretivas com responsável e prazo
- **Acompanhamento:** as ações viram issues no GitHub com o rótulo `coe`. A análise só fecha quando as ações de prioridade alta estiverem concluídas.

---

## 3. Runbooks (RESILIENCY-13)

### RB-01: Rollback da API ou do worker
- **Durante o bake time:** o rollback é automático pelo alarme de deploy. A ação humana é só confirmar que o tráfego voltou para a versão anterior, com 5xx normal e alvos saudáveis.
- **Depois do bake time:** rodar o pipeline de deploy com a versão anterior, pela tag da imagem ou da task definition. Validar o dashboard.
- **Com migração:** como as migrações são compatíveis com a versão anterior, a versão antiga funciona com o schema novo. Não desfazer a migração.

### RB-02: Failover do RDS Multi-AZ
- **Automático:** a AWS promove a réplica, em geral em 1 a 2 minutos.
- **Validação:**
  - o alarme de saúde profunda volta ao normal
  - as tasks reconectam (o pool recria as conexões)
  - o outbox volta a entregar
- **Se as tasks não reconectarem:** forçar um novo deploy, que recria as tasks.

### RB-03: Restauração do RDS para um ponto no tempo (RTO de 1 h, RPO de 5 min)
1. Restaurar para uma nova instância, no horário anterior ao problema, pelo console ou pelo Terraform.
2. Atualizar o segredo do endpoint e da credencial no Secrets Manager.
3. Fazer um novo deploy da API e do worker.
4. Validar a saúde profunda, uma conta de teste e o outbox.
5. Registrar o horário da restauração. Os dados posteriores a ele foram perdidos dentro do RPO.

### RB-04: Perda de uma zona de disponibilidade
- **Automático:** o ECS mantém as tasks na outra zona, o ALB para de enviar tráfego para a zona perdida e o RDS faz failover se o primário estava nela.
- **Validação:** as tasks voltam ao mínimo de 2 na zona saudável e os alarmes voltam ao normal.

### RB-05: Didit indisponível
- **Automático:** o circuit breaker abre e o app mostra a mensagem para tentar mais tarde. A consulta periódica recupera os resultados quando a Didit volta.
- **Ação:** consultar a página de status da Didit e registrar o incidente. Não desligar o breaker manualmente.

### RB-06: Eventos do outbox em `FALHOU`
1. Ver o `lastError` dos eventos pelo `id`.
2. Corrigir a causa (por exemplo, o token do Expo).
3. Reprocessar com o script administrativo, que volta o evento para `PENDENTE` com `attempts = 0`. O script será criado na Code Generation e só roda pelo pipeline, com registro de quem executou.

### RB-07: Inicialização recusada por configuração
1. Ler o log `CONFIG_STARTUP_REFUSED` para ver o motivo: `APP_ENV` inválido ou mock proibido.
2. Corrigir o parâmetro no SSM pelo processo de mudança.
3. Fazer um novo deploy.

---

## 4. Cenários de teste de resiliência (RESILIENCY-14, executados em Operations)

| ID | Cenário | Como provocar | Resultado esperado |
|---|---|---|---|
| RT-01 | Failover do RDS | Reboot com failover do RDS | Indisponibilidade parcial de até 2 minutos, sem perda de dados, e o alarme de RDS dispara e volta ao normal |
| RT-02 | Queda de uma task da API | Parar uma task | O ALB tira a task, o ECS sobe outra e não há 5xx acima do alarme |
| RT-03 | Queda de uma task do worker | Parar a task que tem a trava | A outra task pega a trava na próxima execução, e nenhum evento é entregue duas vezes |
| RT-04 | Rollback blue/green | Implantar uma versão que devolve 500 | O alarme de deploy dispara e o tráfego volta para a versão anterior durante o bake |
| RT-05 | Restauração do backup | Restaurar para um ponto no tempo em instância nova | Restauração concluída dentro do RTO de 1 h, com dados até 5 minutos antes |
| RT-06 | Didit indisponível | Bloquear a saída para a Didit ou usar um adapter com falha | O breaker abre, o app mostra a mensagem, os resultados são recuperados quando ela volta e o alarme dispara |
| RT-07 | Expo indisponível | Adapter do Expo com falha | O outbox tenta de novo com backoff, o status da conta continua correto e o evento vai para `FALHOU` com alarme no limite |
| RT-08 | Perda de zona | AWS Fault Injection Service com a ação de interrupção de zona, se disponível na conta | O serviço continua na outra zona |

- **Frequência sugerida:** RT-02, RT-03 e RT-04 a cada release relevante. Os demais a cada trimestre em Operations.
- **Registro dos resultados:** em issues do GitHub com o rótulo `resilience-test`.
