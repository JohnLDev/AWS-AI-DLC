# Requisitos: Onboarding com KYC em app mobile (Luby, Projeto 3)

## Análise de intenção

- **Pedido do usuário:** construir, no workshop AI-DLC, o fluxo de abertura de conta de pessoa física com validação de identidade (KYC) em app mobile, conforme `vision.md` e `tech-env.md`.
- **Tipo de pedido:** projeto novo (greenfield).
- **Escopo estimado:** vários componentes (app mobile iOS e Android, backend REST, infraestrutura AWS, integrações com Didit, Cognito e Expo Push).
- **Complexidade estimada:** moderada a complexa. O fluxo de negócio é claro, mas envolve integração com SDK de terceiro, conformidade com a LGPD e três extensões obrigatórias (Security, Property-Based Testing, Resiliency).
- **Profundidade desta análise:** Standard.

## Fontes

- `vision.md` (Workshop Vision aprovado)
- `tech-env.md` (Technical Environment aprovado)
- `aidlc-docs/inception/requirements/requirement-verification-questions.md`
- `aidlc-docs/inception/requirements/requirement-followup-questions.md`

## Escopo

### Dentro do escopo
- Cadastro de pessoa física, do primeiro dado até a tela inicial.
- Validação de identidade com o SDK da Didit (documento e selfie).
- Registro dos aceites com prova verificável.
- Login com CPF e senha, retomada do cadastro e bloqueio progressivo.
- Notificação push quando uma conta sai do estado "em análise".
- Infraestrutura AWS em um único ambiente para o workshop.

### Fora do escopo
- Conta de pessoa jurídica (KYB).
- Análise manual no backoffice dos casos em revisão.
- Biometria no login e desbloqueio por prova de vida.
- Recuperação de senha.
- Confirmação de e-mail.
- Envio real de SMS (simulado no workshop).
- Saldo, extrato ou qualquer operação bancária.
- Recuperação de desastre entre regiões.

---

## Requisitos funcionais

### FR-01: Dados pessoais
O app coleta nome completo, CPF, data de nascimento, e-mail e renda mensal.
- O CPF é validado pelos dígitos verificadores no app e no backend.
- Um CPF só pode ter uma conta.
- A pessoa precisa ter pelo menos 18 anos na data do cadastro. Menores recebem uma mensagem de que não podem abrir conta.
- O e-mail é validado pelo formato e não é confirmado (decisão do workshop).

### FR-02: Endereço
O app coleta o endereço da pessoa.

### FR-03: Confirmação do celular
O app coleta o número de celular e pede um código de confirmação.
- No workshop, o envio é simulado: o código é fixo ou aparece em log de desenvolvimento.
- A simulação só funciona com um sinalizador de ambiente ativo e nunca em produção (ver NFR-SEC-12).

### FR-04: Criação de senha
A pessoa cria uma senha.
- A senha tem no mínimo 8 caracteres e é checada contra listas de senhas vazadas (SECURITY-12).
- O armazenamento da senha fica com o Amazon Cognito.

### FR-05: Aceite dos Termos de uso e da Política de privacidade
A pessoa aceita os Termos de uso e a Política de privacidade.
- Os textos são exemplos criados no workshop, versionados (o conteúdo jurídico real fica para depois).
- Cada aceite registra o tipo do documento, a versão, a data e hora (UTC) e o hash SHA-256 do texto aceito.
- O backend calcula o hash a partir do texto que ele mesmo guarda. O cliente informa só o tipo e a versão.
- Cada registro de aceite também tem um hash próprio, para provar que não foi alterado (`vision.md`, Unique Value).
- Os registros de aceite não podem ser alterados nem apagados pela aplicação.

### FR-06: Criação da conta
Depois da senha e dos aceites, o backend cria a conta com o status "aguardando validação de identidade".
- A conta é um registro de usuário com status, sem dados bancários.
- O usuário é criado no Cognito nesse momento.

### FR-07: Validação de identidade
O app executa o SDK da Didit (`@didit-protocol/sdk-react-native`) para a foto do documento e a prova de vida por selfie.
- O backend cria a sessão na Didit (`POST /v3/session/`) com a API key e entrega ao app só o `session_token`. A API key nunca vai para o aparelho.
- O status que o SDK devolve no app serve só para mostrar progresso. O status da conta vem do backend (FR-08).
- O backend guarda só o resultado e o identificador do processo da Didit.
- O backend nunca recebe nem guarda imagens do documento ou da selfie.

### FR-08: Recebimento do resultado da Didit
- O resultado chega por webhook da Didit.
- O backend verifica cada webhook antes de processá-lo:
  - assinatura HMAC-SHA256 do cabeçalho `X-Signature-V2`
  - rejeição de `X-Timestamp` a mais de 300 segundos do relógio do servidor
  - comparação em tempo constante
- O processamento do webhook é idempotente: o mesmo evento recebido duas vezes não muda o resultado.
- Uma rotina periódica consulta a API da Didit para contas que terminaram o SDK e não receberam resultado. Isso cobre webhooks perdidos.
  - **Ambiente de testes:** roda a cada 30 segundos e consulta contas sem resultado há mais de 30 segundos.
  - **Produção:** roda a cada 5 minutos e consulta contas sem resultado há mais de 10 minutos.
  - **Limite:** depois de 24 horas sem resultado, a consulta para e um alarme é gerado para investigação.
  - Os valores são configuráveis por ambiente.

### FR-09: Mock da decisão de KYC (workshop)
Com o sinalizador de mock ativo, o resultado final do KYC vem do último dígito do CPF. O SDK da Didit continua rodando normalmente no app.

| Último dígito do CPF | Resultado |
|---|---|
| 0 a 4 | Aprovado direto |
| 5 a 7 | Negado direto |
| 8 | Em análise, depois aprovado |
| 9 | Em análise, depois negado |

- A conta fica 1 minuto em "em análise" antes de mudar para aprovada ou negada. O valor é configurável.
- Como o resultado depende só do CPF, uma nova tentativa (FR-16) com o mesmo CPF dá sempre o mesmo resultado.
- Os utilitários de teste incluem um gerador de CPF válido com o último dígito escolhido.
- O mock nunca pode estar ativo em produção (ver NFR-SEC-12).

### FR-10: Status da conta e resposta ao cliente
- A conta tem os status: aguardando validação de identidade, em análise, aprovada e negada.
- O app mostra uma tela clara para cada status.
- Toda mudança de status é registrada com origem (webhook, consulta periódica ou mock), data e hora, status anterior e status novo (SECURITY-13).

### FR-11: Notificação push
Quando uma conta sai de "em análise", o backend envia uma notificação push pelo Expo Push Notifications.
- O app registra o token de push do aparelho no backend.
- O texto do push não leva dados pessoais nem o resultado. Ele avisa só que há uma atualização, e o app busca o status no backend.
- Se o envio do push falhar, o status continua correto e o app mostra o resultado na próxima abertura (NFR-RES-06).

### FR-12: Login com CPF e senha
- O app envia CPF e senha ao backend, que autentica no Cognito.
- Conta aprovada: vai para a tela inicial.
- Conta negada ou em análise: vê a tela do seu status e não acessa a tela inicial.
- Conta aguardando validação de identidade: segue para a retomada (FR-13).
- **Sessão:** o access token dura 15 minutos e o refresh token dura 7 dias. Depois disso, a pessoa entra de novo com CPF e senha.
- O refresh token é renovado a cada uso, e o logout o revoga.
- Os tokens ficam em armazenamento seguro do aparelho.
- Um bloqueio de login (FR-14) não derruba uma sessão já aberta.

### FR-13: Retomada do cadastro
- A pessoa que sai do cadastro depois de criar a senha volta entrando com CPF e senha.
- O app continua do ponto salvo.
- Se a validação de identidade foi interrompida, ela recomeça do início.
- Antes de criar a senha, o cadastro fica num rascunho no backend. O token do rascunho fica no armazenamento seguro do aparelho, e a pessoa retoma no mesmo aparelho de onde parou, até o rascunho expirar (prazo [definir no Functional Design]).
- A pessoa pode descartar o rascunho e recomeçar o cadastro quando quiser. O backend apaga o rascunho descartado.
- Rascunhos expirados são apagados pelo backend.
- A senha nunca fica no rascunho. Ela só é enviada na criação da conta (FR-06).
- *(Alterado no Application Design em 2026-12-09, a pedido do usuário. Antes: "Quem sai antes de criar a senha recomeça o cadastro do zero.")*

### FR-14: Bloqueio progressivo de login
- Depois de 3 tentativas erradas seguidas, o login daquele CPF fica bloqueado.
- A duração dobra a cada novo bloqueio: 15 min, 30 min, 1 h, 2 h, 4 h, 8 h, 16 h e 24 h, que é o teto.
- O desbloqueio é automático quando o tempo acaba.
- Cada novo nível exige mais 3 tentativas erradas.
- O contador e o nível zeram após um login bem-sucedido.
- O bloqueio vale por CPF.
- Durante o bloqueio, o app informa quando a pessoa pode tentar de novo, sem dizer se o CPF existe.

### FR-15: Tela inicial
A conta aprovada chega a uma tela simples de boas-vindas.

### FR-16: Nova tentativa após conta negada
- Uma conta negada pode refazer só a validação de identidade depois de 3 meses. Os dados e os aceites são mantidos.
- O prazo é configurável por ambiente: curto no workshop (por exemplo, 2 minutos) e de 3 meses em produção.
- Cada CPF tem no máximo 3 novas tentativas. Depois disso, a negação é definitiva e a pessoa é orientada a procurar o atendimento.
- Cada nova tentativa fica registrada no histórico de status (FR-10).
- Antes do prazo, o app mostra quando a pessoa pode tentar de novo.

---

## Requisitos não funcionais

### Plataforma e stack
- **NFR-PLT-01:** o app roda em iOS e Android com a mesma interface, feito em React Native com Expo e Expo Router.
- **NFR-PLT-02:** o app usa development build do Expo, porque o SDK da Didit não roda no Expo Go (confirmado em `technical-validation.md`).
  - Base: Expo SDK 58 (React Native 0.88, New Architecture), com o config plugin da Didit e as permissões de câmera em `expo.ios.infoPlist`.
  - Os builds nativos precisam de JDK 17 e Xcode 26.4 ou superior, na máquina do time ou no EAS Build. O build iOS com Xcode 27.2 foi validado no spike.
- **NFR-PLT-03:** o backend é um monólito modular em TypeScript com Express, em container no Amazon ECS Fargate, na região `us-east-1`.
- **NFR-PLT-04:** o banco é Amazon RDS for PostgreSQL. A infraestrutura é Terraform, com state em S3 e lock.
- **NFR-PLT-05:** a API é REST em JSON, com prefixo `/v1` e erros em RFC 9457 (`application/problem+json`).
- **NFR-PLT-06:** o backend usa Node.js 26 (Active LTS) e o projeto usa TypeScript 6.0. O TypeScript 7.0 fica de fora porque não tem API programática, e o ts-jest e o typescript-eslint dependem dela. A migração para o 7.1 fica para depois.
  - As versões exatas ficam fixadas no `package.json`, no `.nvmrc` e na imagem Docker, sem a tag `latest`.
  - O Expo SDK 58 exige Node 22.13 ou superior. O Node 26 foi validado no spike (`technical-validation.md`).

### Segurança e conformidade (extensão Security Baseline ativa)
- **NFR-SEC-01 (LGPD):** minimização de dados. O backend guarda só o necessário. Imagens de documento e selfie ficam com a Didit.
- **NFR-SEC-02 (SECURITY-01):** o RDS e qualquer outro armazenamento têm criptografia em repouso. Todo tráfego usa TLS 1.2 ou superior.
- **NFR-SEC-03 (SECURITY-02, 03):** o ALB tem access logs. O backend usa log estruturado com timestamp, ID de correlação, nível e mensagem, enviado ao CloudWatch. Senhas, tokens, códigos e dados pessoais não aparecem nos logs. O CPF aparece mascarado.
- **NFR-SEC-04 (SECURITY-05):** toda entrada da API é validada por schema, com tipo, tamanho máximo, formato e limite de tamanho do corpo. Consultas ao banco são parametrizadas.
- **NFR-SEC-05 (SECURITY-06, 07):** as roles IAM seguem privilégio mínimo, sem curingas não justificados. A rede nega tudo por padrão, o banco fica em subnet privada e só o ALB é público, nas portas 80 e 443.
- **NFR-SEC-06 (SECURITY-08):** toda rota exige autenticação, exceto as marcadas como públicas (cadastro, login e webhook). O token é validado no servidor a cada requisição. Cada pessoa só acessa os próprios dados (prevenção de IDOR).
- **NFR-SEC-07 (SECURITY-09, 15):** as respostas de erro são genéricas, sem stack trace. Há um tratador global de erros, e em caso de falha o sistema nega o acesso.
- **NFR-SEC-08 (SECURITY-10, 13):** as dependências usam lock file e passam por scan de vulnerabilidades no CI. As imagens Docker e o CI não usam a tag `latest`. O build gera um SBOM. Só pessoas autorizadas alteram o pipeline.
  - O plugin da Didit busca o artefato Android no branch `main` do repositório Maven da Didit no GitHub. A versão é fixada pelo pacote, mas essa origem precisa ser avaliada e registrada na análise de cadeia de suprimentos.
- **NFR-SEC-09 (SECURITY-11):** há rate limiting no cadastro, no login, na confirmação do celular e no webhook. O design trata casos de abuso, entre eles:
  - bloqueio proposital da conta de terceiros pelo CPF
  - tentativas repetidas de passar no KYC depois de uma negação (limitadas pelo FR-16)
  - enumeração de CPFs cadastrados
  - repetição de webhooks
  - uso do mock fora do workshop
- **NFR-SEC-10 (SECURITY-12):** segredos (credenciais da Didit, do banco e do Expo) ficam no AWS Secrets Manager. A configuração não sensível fica no SSM Parameter Store. Nenhuma credencial vai para o código ou para a IaC. No app, os tokens ficam em armazenamento seguro do aparelho (OWASP MASVS).
- **NFR-SEC-11 (SECURITY-14):** há alarmes para falhas repetidas de autenticação, falhas de autorização e webhooks rejeitados. Os logs ficam pelo menos 90 dias, e a aplicação não pode apagá-los.
- **NFR-SEC-12:** os sinalizadores de mock (KYC por CPF e código de celular simulado) ficam desligados por padrão. O backend se recusa a iniciar se algum deles estiver ligado em um ambiente marcado como produção.
- **NFR-SEC-13:** a Luby segue como referência o OWASP ASVS nível 2 no backend e o OWASP MASVS no app.
- **NFR-SEC-14:** a região `us-east-1` coloca dados pessoais fora do Brasil. Isso é aceito no workshop, mas o jurídico e o time de compliance precisam confirmar antes de produção.
  - A confirmação cobre três fluxos internacionais: a AWS, a Didit (dados biométricos, que são sensíveis pelo art. 11 da LGPD) e o Expo Push.
  - A referência é a Resolução CD/ANPD nº 19/2024. As perguntas para o jurídico estão em `technical-validation.md`.

### Resiliência (extensão Resiliency Baseline ativa)
- **NFR-RES-01 (RESILIENCY-02):** as metas são 99,9% de disponibilidade, RTO de 1 h e RPO de 5 min.
- **NFR-RES-02 (RESILIENCY-08, 11):** a arquitetura usa uma única região (`us-east-1`), sem recuperação de desastre entre regiões. O ECS roda em pelo menos 2 zonas de disponibilidade, o RDS em Multi-AZ, e o ALB distribui o tráfego entre as zonas.
- **NFR-RES-03 (RESILIENCY-12):** o RDS tem backups automáticos com retenção de 7 dias, restauração para um ponto no tempo e backups criptografados. A restauração passa por um teste documentado.
  - Os registros de aceite e o histórico de status ficam no banco enquanto a conta existir. Eles não dependem da retenção do backup.
- **NFR-RES-04 (RESILIENCY-03, 04):** o CI/CD usa GitHub Actions. O AI-DLC propõe um processo leve de gestão de mudanças, com registro, aprovação e nota de rollback.
  - **Deploy:** blue/green nativo do ECS, com bake time.
  - **Rollback:** o tráfego volta para as tasks blue.
  - **Banco:** as migrações precisam ser compatíveis com a versão anterior, porque as duas versões usam o mesmo banco durante o deploy.
- **NFR-RES-05 (RESILIENCY-05, 06, 07):** há métricas de latência, erros, vazão e saturação, além de um dashboard no CloudWatch. O backend expõe um health check simples, ligado ao ALB, e um health check profundo que verifica o banco. Há alarmes de degradação, como falha de backup ou operação em uma única zona.
- **NFR-RES-06 (RESILIENCY-10):** todas as chamadas externas (Didit, Cognito, Expo Push, banco) têm timeout explícito. Há circuit breaker para a Didit. Cada falha tem um comportamento degradado definido:
  - **Push:** se o push falhar, o cadastro não é bloqueado.
  - **Didit:** se a Didit estiver indisponível, o app mostra uma mensagem e permite tentar de novo.
- **NFR-RES-07 (RESILIENCY-09):** o ECS tem auto scaling com mínimo de 2 tasks (uma por zona) e máximo de 4. O gatilho é o uso de CPU e o número de requisições por task. As tasks green do deploy blue/green não contam para esse limite. As cotas de serviço relevantes ficam documentadas.
- **NFR-RES-08 (RESILIENCY-15):** o AI-DLC propõe um processo leve de resposta a incidentes e de análise pós-incidente (Correction of Errors), e os alarmes alimentam esse processo.
- **NFR-RES-10 (RESILIENCY-14):** os cenários de teste de resiliência ficam documentados no design e são executados na fase de Operations. Os cenários são:
  - failover do RDS Multi-AZ
  - queda de uma task do ECS
  - rollback blue/green
  - restauração do backup
  - Didit indisponível
- **NFR-RES-09 (RESILIENCY-01):** cada componente recebe uma classificação de criticidade no Application Design. A classificação inicial é:
  - **Críticos:** backend, RDS e Cognito.
  - **Crítica e externa:** Didit.
  - **Média:** Expo Push.

### Testes (extensão Property-Based Testing ativa, enforcement completo)
- **NFR-TST-01:** os testes usam Jest no backend e no app, com 80% de cobertura de linhas no backend. No app, a meta de 80% vale para a lógica de negócio.
- **NFR-TST-02:** testes unitários e de integração são obrigatórios. A Didit é simulada com mock do SDK no app e da API no backend.
- **NFR-TST-03:** o teste e2e do fluxo completo roda no sandbox da Didit, nos resultados aprovado e negado. É o critério de sucesso do workshop.
- **NFR-TST-04 (PBT-09):** o framework de testes baseados em propriedades é o fast-check, integrado ao Jest. A confirmação fica para o NFR Requirements.
- **NFR-TST-05 (PBT-01):** estes candidatos a propriedades passam por análise no Functional Design:
  - validação e geração de CPF
  - progressão do bloqueio
  - hash dos aceites
  - transições de status da conta
  - regra do mock por dígito
  - idempotência do webhook
- **NFR-TST-07:** os fluxos do app têm automação de interface **nativa com Appium** (XCUITest no iOS, UiAutomator2 no Android, cliente WebdriverIO), sobre os builds de Release, usando os `testID`.
  - **Execução:** o Android roda a cada PR. O iOS roda no merge para a `main` e por acionamento manual.
  - **Escopo:** cada unidade com telas (U2, U3, U4) entrega os cenários das suas histórias.
  - **Limite:** a prova de vida da Didit exige câmera real e continua no e2e manual em aparelho (NFR-TST-03).
  - *(Acrescentado em 2026-12-10 a pedido do usuário. O Playwright foi considerado e substituído pelo Appium, opção A.)*
- **NFR-TST-06:** o CI bloqueia o merge se falhar lint, typecheck, testes (com o limite de cobertura e PBT com seed registrada) ou `terraform validate`.

---

## Rastreabilidade com os critérios de sucesso do `vision.md`

| Critério do vision | Requisitos |
|---|---|
| Fluxo completo do primeiro dado à tela inicial, nos dois resultados | FR-01 a FR-15, NFR-TST-03 |
| Resultado da Didit refletido no status em 100% dos testes | FR-07, FR-08, FR-09, FR-10 |
| 100% dos aceites com versão, data e hora e hash | FR-05 |
| Login: aprovada entra, negada ou em análise não acessa a tela inicial | FR-12, FR-16 |
| Tempo de cadastro (TBD, medir no workshop) | Medição no teste e2e |

## Decisões das perguntas em aberto

| Pergunta | Decisão | Requisito |
|---|---|---|
| Idade mínima | 18 anos | FR-01 |
| Conta negada | Nova tentativa só de KYC após 3 meses (configurável), no máximo 3 vezes | FR-16 |
| Tempo do mock em análise | 1 minuto, configurável | FR-09 |
| Consulta periódica à Didit | Testes: 30 s e 30 s. Produção: 5 min e 10 min. Para em 24 h com alarme. | FR-08 |
| Sessão | Access token de 15 min, refresh de 7 dias | FR-12 |
| Backups e auto scaling | Retenção de 7 dias; ECS com mínimo de 2 e máximo de 4 tasks | NFR-RES-03, NFR-RES-07 |
| Testes de resiliência | Cenários documentados, execução em Operations | NFR-RES-10 |
| Versões | Node.js 26 LTS e TypeScript 6.0 | NFR-PLT-06 |

## Pendências fora do código (não bloqueiam)

Resultados em `technical-validation.md`.

- **Teste no sandbox da Didit:** precisa da API key, de um workflow configurado e de um aparelho físico. No iOS, a compatibilidade com o Expo já foi confirmada por build e execução no simulador.
- **Build Android:** precisa de JDK 17 (a máquina tem JDK 11) ou do EAS Build.
- **NFC no SDK da Didit:** decidir no design se fica ligado. RG e CNH normalmente não têm chip, e o NFC eleva o mínimo do iOS para 15.
- **Residência de dados:** o jurídico e o compliance precisam responder às perguntas de `technical-validation.md` antes de produção.
