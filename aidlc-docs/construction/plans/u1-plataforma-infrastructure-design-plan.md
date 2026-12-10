# Infrastructure Design Plan: U1 Plataforma

A U1 cria a infraestrutura compartilhada por todas as unidades.

Já está decidido:
- AWS em `us-east-1`, uma conta por ambiente (só o `workshop` agora)
- ECS Fargate com API de 2 a 4 tasks e worker com 2 tasks, em blue/green
- RDS PostgreSQL Multi-AZ com backup de 7 dias
- ALB com WAF, Cognito, Secrets Manager, SSM, CloudWatch e SNS por e-mail
- Terraform com state em S3 e lock, e GitHub Actions com OIDC

Cada pergunta indica a opção que recomendo.

## Perguntas

## Question 1
Domínio e certificado HTTPS. O ALB e o webhook da Didit precisam de uma URL pública com HTTPS.

A) Subdomínio de um domínio da Luby que já está no Route 53, por exemplo `api.kyc-workshop.<dominio>`. O certificado é emitido pelo ACM com validação automática por DNS. Informe o domínio.

B) Subdomínio de um domínio da Luby em outro provedor de DNS. O certificado é emitido pelo ACM, e alguém da Luby cria manualmente o registro CNAME de validação.

C) Sem domínio próprio no workshop: CloudFront na frente do ALB, com o certificado padrão `*.cloudfront.net`. O WAF fica no CloudFront, e o ALB só aceita tráfego vindo do CloudFront.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, se a Luby tiver um domínio no Route 53. Se não tiver ou se o domínio demorar, C não depende de ninguém de fora.

[Answer]: C (resposta no chat: "nao", sem domínio no Route 53; CloudFront com certificado padrão, sem objeção do usuário)

## Question 2
Qual conta AWS usar no ambiente `workshop`?

A) Uma conta dedicada que já existe. Informe o ID na Code Generation, por variável, sem colocar no repositório.

B) Uma conta nova a ser criada no AWS Organizations da Luby antes do workshop

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A ou B. O importante é não usar uma conta compartilhada com outros sistemas.

[Answer]: 

## Question 3
Qual instância e qual versão do RDS PostgreSQL usar?

A) `db.t4g.medium` (Graviton, 4 GiB) Multi-AZ, com a versão major mais recente suportada pelo RDS (a confirmar na Code Generation) e armazenamento gp3 de 20 GB com crescimento automático. Comporta as 58 conexões com muita folga.

B) `db.t4g.small` (2 GiB) Multi-AZ, mais barata e com folga menor

C) `db.m7g.large` (8 GiB) Multi-AZ, com desempenho estável e mais cara

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, por equilibrar custo e folga para o workshop.

[Answer]: 

## Question 4
Qual arquitetura e qual tamanho usar nas tasks do Fargate?

A) ARM64 (Graviton). API com 0,5 vCPU e 1 GB, worker com 0,25 vCPU e 0,5 GB.

B) x86_64 com os mesmos tamanhos

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque o Graviton custa menos e a imagem distroless do Node 26 existe para ARM64. A imagem precisa ser gerada para ARM64 no CI.

[Answer]: 

## Question 5
Como as tasks acessam a internet? A Didit, o Expo e o Cognito são acessados pela internet. Os serviços AWS de suporte (ECR, Logs, Secrets Manager, SSM e S3) usam VPC endpoints.

A) Um NAT gateway por zona (2 no total). Se uma zona cair, a outra continua com saída.

B) Um único NAT gateway, que custa a metade. Se a zona dele cair, as tasks da outra zona perdem acesso à Didit, ao Expo e ao Cognito. Isso exige registrar uma exceção à RESILIENCY-08.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, por coerência com a decisão de várias zonas e com a meta de 99,9%.

[Answer]: 

## Question 6
Como o Cognito identifica o usuário e como checa senhas vazadas (FR-04)?

A) O nome de usuário no Cognito é um UUID, sem o CPF. O backend localiza o UUID pelo CPF no próprio banco e autentica com o fluxo de administrador (`AdminInitiateAuth`), usando a role da task. Senhas vazadas são checadas pela proteção contra credenciais comprometidas do Cognito, que exige o plano **Plus**, com custo por usuário ativo.

B) Nome de usuário em UUID, como na A, no plano **Essentials**. Senhas vazadas são checadas pelo backend na API do Have I Been Pwned por k-anonimato, que envia só os 5 primeiros caracteres do hash SHA-1 da senha. É mais uma dependência externa.

C) Nome de usuário igual ao CPF, com as mesmas opções de checagem da A ou da B. O CPF passa a ficar também no Cognito.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque o CPF fica fora do Cognito (LGPD), a checagem usa o recurso nativo e não há dependência nova. O custo do plano Plus é pequeno no volume do workshop.

[Answer]: B (resposta no chat: "B) API Have I Been Pwned (Pwned Passwords)"): username UUID, plano Essentials, checagem pela Pwned Passwords range API com k-anonimato; se a API estiver indisponível, o cadastro segue e o evento é registrado

## Question 7
Como travar o state do Terraform?

A) Lock nativo do S3 (`use_lockfile = true`, Terraform 1.10 ou superior), sem tabela DynamoDB. Bucket com versionamento, criptografia e acesso público bloqueado, criado por um passo de bootstrap separado.

B) Bucket S3 com tabela DynamoDB para o lock (modelo antigo)

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, que é o método atual e evita mais um recurso.

[Answer]: 

## Question 8
Quais e-mails recebem os alarmes do SNS?

A) Uma lista de distribuição do time, informada por variável do Terraform na Code Generation, fora do repositório

X) Other (please describe after [Answer]: tag below)

[Answer]: 

## Question 9
Configurar um alerta de custo (AWS Budgets) na conta do workshop?

A) Sim, com limite mensal informado por variável e alertas em 50%, 80% e 100% enviados para o mesmo e-mail dos alarmes

B) Não

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque NAT, RDS Multi-AZ, WAF e o Cognito Plus têm custo fixo mesmo sem uso.

[Answer]: 

## Etapas de execução

- [ ] 1. Ler o functional design e o NFR design da U1
- [ ] 2. Gerar `aidlc-docs/construction/u1-plataforma/infrastructure-design/infrastructure-design.md`, mapeando cada componente lógico (LC-01 a LC-13) para os serviços AWS, com configuração de segurança e resiliência
- [ ] 3. Gerar `deployment-architecture.md` com a rede (VPC, subnets, rotas, security groups, endpoints), o deploy blue/green, o pipeline e o diagrama
- [ ] 4. Gerar `aidlc-docs/construction/shared-infrastructure.md` com o que a U1 entrega às unidades U2 a U4 (saídas do Terraform, parâmetros e segredos)
- [ ] 5. Listar as cotas de serviço relevantes (RESILIENCY-09) e a estimativa de custo mensal
- [ ] 6. Avaliar a conformidade das extensões
