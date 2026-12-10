# Requirements Follow-up Questions

Algumas respostas do primeiro arquivo abriram pontos novos, e a extensão de Resiliency, que você ativou, exige algumas decisões já nesta etapa. Preencha a letra depois de cada `[Answer]:`.

A pergunta de CI/CD da extensão de Resiliency não aparece aqui porque o `tech-env.md` já responde: GitHub Actions.

---

## Parte 1: Pontos abertos pelas respostas

## Question F1
Na resposta 2 você escolheu notificação push. Qual serviço envia o push?

A) Expo Push Notifications (serviço do Expo, que repassa para APNs e FCM)

B) Amazon SNS Mobile Push, integrado direto com APNs e FCM

C) Simulado no workshop (o backend registra o evento e o app mostra o resultado ao abrir), com push real depois

X) Other (please describe after [Answer]: tag below)

[Answer]: A (resposta no chat: "Expo push")

## Question F2
O que tira uma conta do estado "em análise"? O painel de revisão manual está fora do escopo.

A) Um revisor decide no console da própria Didit, e a Didit envia o resultado final por webhook

B) No workshop a conta fica em análise. O fluxo só precisa mostrar esse estado e aceitar uma mudança posterior.

X) Other (please describe after [Answer]: tag below)

[Answer]: X: "Vamos trabalhar com valores mockados exemplo número final do cpf para sair de análise ou não" (detalhes em C1 e C2 abaixo)

## Question F3
Na resposta 1 você escolheu só webhook. Se um webhook da Didit se perder, a conta fica parada no status anterior. Como tratar isso?

A) Manter só o webhook e confiar nas retentativas da Didit

B) Webhook como fonte principal e uma consulta periódica à API da Didit para contas paradas há mais de um tempo limite

X) Other (please describe after [Answer]: tag below)

[Answer]: B (interpretado da resposta no chat: "Sim")

## Question F4
Na resposta 7, o desbloqueio é por nova prova de vida. Como o sistema confirma que é a mesma pessoa da abertura de conta? O backend não guarda imagens.

A) Fluxo de autenticação biométrica da Didit, que compara a nova selfie com a do processo de KYC original

B) Nova validação completa (documento e selfie), comparando o CPF do documento com o da conta

C) Só prova de vida, sem comparação facial (não recomendado: não prova que é a mesma pessoa)

X) Other (please describe after [Answer]: tag below)

[Answer]: X: "Vamos mudar o mecanismo de bloqueio para ser um bloqueio progressivo com desbloqueio automático 15m 30m 1h..." (substitui o desbloqueio por prova de vida da resposta 7; detalhes em C3 abaixo)

## Question F5
O `vision.md` deixa "biometria no login" fora do escopo do workshop. O desbloqueio por prova de vida entra no workshop?

A) Sim, entra no escopo do workshop

B) Não. No workshop só entra o bloqueio após 3 tentativas. O desbloqueio fica para depois.

X) Other (please describe after [Answer]: tag below)

[Answer]: B: "Não vamos alterar o escopo, manter fora"

## Question F6
Na resposta 6, a pessoa que sai depois de criar a senha retoma na validação de identidade. Como ela se identifica ao voltar?

A) Entra com CPF e senha, e o app leva direto para a validação de identidade

B) Informa o CPF e confirma um código no celular (simulado no workshop)

X) Other (please describe after [Answer]: tag below)

[Answer]: A: "Através de CPF e senha, começamos o fluxo com a autenticação do usuário para que ele possa continuar e salvar onde ele parou"

---

## Parte 2: Decisões exigidas pela extensão de Resiliency

## Question: RTO/RPO Goals and Disaster Recovery Strategy
Quais são as metas de RTO (tempo máximo fora do ar) e RPO (perda máxima de dados)? Elas definem a estratégia de recuperação de desastre e o nível de redundância.

A) RPO/RTO: horas. Estratégia Backup & Restore, custo mais baixo ($). Os dados ficam em backup e nada roda em outra região. Em caso de falha, recria pela IaC e restaura os backups. Para cargas não críticas.

B) RPO/RTO: dezenas de minutos. Estratégia Pilot Light, custo $$. Dados replicados, serviços parados e ligados na falha. Para cargas importantes.

C) RPO/RTO: minutos. Estratégia Warm Standby, custo $$$. Dados replicados, serviços rodando com capacidade reduzida. Para aplicações críticas para o negócio.

D) RPO/RTO: quase tempo real. Estratégia Multi-site Active/Active, custo mais alto ($$$$). Serviços rodando em várias regiões ao mesmo tempo. Para cargas sem tolerância a parada.

E) N/A. Uma região basta, sem recuperação entre regiões. Conta com várias zonas de disponibilidade dentro da região.

X) Other (please describe after [Answer]: tag below)

[Answer]: E (resposta no chat)

## Question: Regional Topology
O sistema precisa rodar em várias regiões, ou uma região com várias zonas de disponibilidade basta?

A) Uma região, várias zonas. Tolera a queda de uma zona, mas não da região inteira. Custo menor. (Combina com as opções A, B ou E acima.)

B) Várias regiões, ativo-passivo. Sobrevive à queda de uma região com failover. Custo maior.

C) Várias regiões, ativo-ativo. Sobrevive à queda de uma região sem parada. Custo mais alto.

X) Other (please describe after [Answer]: tag below)

[Answer]: A (resposta no chat)

## Question: Change Management Process
Como as mudanças em produção serão governadas? O AI-DLC segue o processo que você indicar, sem inventar outro.

A) Usar o processo de gestão de mudanças que a Luby já tem. Informe o nome ou a ferramenta (por exemplo Jira, ServiceNow, comitê interno).

B) Não há processo formal. O AI-DLC propõe um processo leve: registro da mudança, aprovação e nota de rollback.

C) N/A. A carga está isenta de gestão formal de mudanças (por exemplo, por ser um projeto de workshop). A justificativa fica documentada.

X) Other (describe after [Answer]: tag below)

[Answer]: B (resposta no chat)

## Question: Rollback Mechanism
Como desfazer um deploy que falhou em produção?

A) Reimplantar a versão anterior do artefato e da IaC (rollback por versão fixa)

B) Blue/green, voltando o tráfego para o ambiente anterior

C) Canary com rollback automático quando a saúde ou as métricas pioram

D) Rollback que também desfaz migrações de banco. Isso precisa de design explícito.

E) Usar o procedimento de rollback que a Luby já tem. Informe a referência.

X) Other (describe after [Answer]: tag below)

[Answer]: B (resposta no chat; alterada de A para B após explicação do blue/green nativo do ECS com Fargate)

## Question: Deployment Style
Qual estratégia de deploy é aceitável para o risco desta carga?

A) Direto, no lugar (custo menor, maior impacto se falhar). Aceitável para cargas não críticas.

B) Rolling, com troca gradual dos containers

C) Blue/green, com troca sem parada e custo maior

D) Canary, com troca gradual do tráfego e rollback automático

X) Other (describe after [Answer]: tag below)

[Answer]: C (resposta no chat)

## Question: Incident Response Process
Como os incidentes em produção são tratados?

A) Usar o processo de resposta a incidentes que a Luby já tem. Informe a referência (por exemplo PagerDuty, plantão interno).

B) Não há processo formal. O AI-DLC propõe um processo leve de resposta a incidentes e de análise pós-incidente (Correction of Errors).

X) Other (describe after [Answer]: tag below)

[Answer]: B (resposta no chat)

---

## Parte 3: Confirmações das respostas da Parte 1

## Question C1
Na F2, o mock pelo final do CPF substitui o quê?

A) Só a saída do estado "em análise". A Didit sandbox decide aprovado, negado ou em análise, e o mock decide o destino das contas que ficaram em análise.

B) A decisão inteira de KYC. O SDK da Didit roda normalmente no app, mas o resultado final (aprovado, negado ou em análise) vem do final do CPF.

X) Other (please describe after [Answer]: tag below)

[Answer]: B (resposta no chat)

## Question C2
Qual regra de dígito o mock usa? O último dígito do CPF é um dígito verificador, então os CPFs de teste precisam ser gerados para terminar no dígito desejado.

A) Final par: aprovado. Final ímpar: negado.

B) Final 0 a 4: aprovado. Final 5 a 8: negado. Final 9: continua em análise.

X) Other (please describe after [Answer]: tag below)

[Answer]: X (resposta no chat "A" sobre as opções revisadas após C1 = B): final 0 a 4 aprovado direto; 5 a 7 negado direto; 8 em análise e depois aprovado; 9 em análise e depois negado. As opções originais A/B deste arquivo não cobriam o estado em análise.

## Question C3
Na F4, o bloqueio progressivo começa após 3 tentativas erradas seguidas, com 15 min, depois 30 min, depois 1 h. O que acontece depois de 1 h? Uma premissa para confirmar: o contador zera após um login bem-sucedido.

A) O tempo continua dobrando (2 h, 4 h...) até o limite de 24 h

B) O tempo para em 1 h e não aumenta mais

C) O tempo continua dobrando sem limite

X) Other (please describe after [Answer]: tag below)

[Answer]: A (resposta no chat): dobra após 1 h (2 h, 4 h, 8 h, 16 h) até o teto de 24 h. Premissas (reset após login, 3 tentativas por nível, bloqueio por CPF) confirmadas no chat: "está correto".

---

## Question: Availability, RTO and RPO Targets (RESILIENCY-02, perguntada no chat)
Quais são as metas numéricas de disponibilidade, RTO e RPO dentro de uma única região?

A) 99,9% de disponibilidade, RTO 1 h, RPO 5 min

B) 99,5% de disponibilidade, RTO 4 h, RPO 1 h

C) 99,95% de disponibilidade, RTO 15 min, RPO 1 min

X) Other (please describe after [Answer]: tag below)

[Answer]: A (resposta no chat)
