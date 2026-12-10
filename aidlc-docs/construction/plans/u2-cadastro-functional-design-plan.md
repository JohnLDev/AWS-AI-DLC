# Functional Design Plan: U2 Cadastro e credenciais

**Histórias:** CAD-01 a CAD-05 e CRED-01 a CRED-04 (`unit-of-work-story-map.md`).

**Módulos e partes:**
- `registration`, completo
- `consent`, completo
- `account`, só a criação, o `existsByCpf` e o primeiro registro no histórico
- `auth`, só `createIdentity`, `deleteIdentity`, o middleware JWT e a emissão de tokens na criação da conta
- telas de cadastro do app

**Base:** `requirements.md` (FR-01 a FR-06 e FR-13), `stories.md`, `component-methods.md`, `services.md` (S1) e as regras da U1 (CPF, idade, erros, outbox).

As histórias deixaram vários valores marcados como `[definir no Functional Design]`. As perguntas abaixo fecham esses valores. Cada uma indica a opção que recomendo.

## Perguntas

## Question 1
Por quanto tempo o rascunho do cadastro vale (CAD-05, FR-13)? O rascunho guarda dados pessoais sem conta, então a LGPD pede um prazo curto.

A) 7 dias contados da última alteração. A limpeza roda no worker a cada hora.

B) 24 horas contadas da última alteração

C) 30 dias contados da última alteração

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Dá tempo de a pessoa voltar sem guardar dados por muito tempo.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 2
Quais regras valem para o código de confirmação do celular (CAD-04)?

A) Código numérico de 6 dígitos, válido por 10 minutos. No máximo 5 erros por código, e depois disso ele é invalidado. Novo código só depois de 60 segundos. No máximo 5 códigos por celular por hora e 10 por rascunho por dia.

B) Código de 4 dígitos, válido por 5 minutos, com 3 erros por código e os mesmos limites de reenvio

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque 6 dígitos e 5 tentativas dão 1 chance em 200 mil por código.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 3
Qual formato de celular aceitar?

A) Só celular brasileiro: DDD válido e 9 dígitos começando com 9, guardado no formato E.164 (`+55DDXXXXXXXXX`)

B) Qualquer número internacional em E.164

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque o público é pessoa física no Brasil.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 4
Quando o CPF já tem conta (CAD-02), o que a pessoa vê? Há um conflito entre duas regras:
- A CAD-02 mostra "Se você já tem conta, entre com CPF e senha".
- A AUT-01 e a AUT-05 exigem não revelar se um CPF existe.

Mostrar essa mensagem no cadastro permite descobrir quais CPFs têm conta (enumeração).

A) Manter a mensagem da CAD-02, que é a melhor experiência, e mitigar a enumeração com rate limiting por origem e alarme (NFR-SEC-09). A AUT-01 continua sem revelar nada no login.

B) Não revelar nada no cadastro. O cadastro segue normalmente com o CPF já usado até a criação da conta. Na criação, a pessoa vê uma mensagem genérica: "Não foi possível concluir. Se você já tem conta, entre com CPF e senha." Para quem tenta enumerar, cada teste fica muito mais caro (exige celular confirmado e senha), mas a pessoa só descobre no fim.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A enumeração é limitada pelo WAF e pelo rate limiting por CPF e origem, e a opção B piora a experiência para quem esqueceu que já tinha conta. A decisão é sua, porque é um equilíbrio entre experiência e segurança.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 5
Quais limites de taxa usar no cadastro, além do WAF (300 requisições a cada 5 minutos por IP)?

A) Criação de rascunho: 10 por IP por hora. Consulta de CPF já cadastrado (CAD-02): 20 CPFs diferentes por IP por hora. Criação de conta: 5 por IP por hora.

B) Valores mais folgados: o dobro de cada um da opção A

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A no workshop, revisando com dados reais depois. Atenção: no workshop todo mundo pode estar no mesmo IP (rede do evento). Se for o caso, a opção B ou um ajuste por configuração evita bloquear o time.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 6
Quais tamanhos e formatos valem para os dados pessoais (CAD-01, CAD-03)?

A) Valores abaixo. Os textos são guardados sem espaços nas pontas e com espaços internos reduzidos a um.
- nome completo: 3 a 120 caracteres, só letras (com acento), espaços, apóstrofo e hífen, com pelo menos 2 palavras
- e-mail: até 254 caracteres, guardado em minúsculas
- renda mensal: valor em centavos, de R$ 0,01 a R$ 10.000.000,00
- CEP com 8 dígitos e UF da lista das 27
- logradouro até 120, número até 10, complemento até 60, bairro até 60, cidade até 60 caracteres

B) Os mesmos campos, sem restrição de caracteres no nome

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A restrição de caracteres também reduz o risco de conteúdo malicioso nos campos de texto (SECURITY-05).

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 7
Além das regras da FR-04 (mínimo de 8 caracteres e checagem na Pwned Passwords), a senha tem mais regras?

A) Máximo de 128 caracteres. Não pode conter o CPF nem a data de nascimento. Sem exigência de maiúscula, número ou símbolo, seguindo a recomendação NIST SP 800-63B. O Cognito fica configurado com a mesma política mínima.

B) Também exigir maiúscula, minúscula, número e símbolo

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque regras de composição levam a senhas previsíveis e o NIST recomenda tamanho mínimo com checagem de senhas vazadas.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 8
Como o backend entrega os tokens de sessão na criação da conta? A U3 precisa deles antes de existir o login (U4).

A) Depois de criar o usuário no Cognito e gravar a conta, o backend autentica no Cognito com a mesma senha (`AdminInitiateAuth`) e devolve o access token e o refresh token na resposta do `POST /v1/accounts`. No ambiente local, o adapter mock do Cognito emite JWTs assinados com uma chave só de desenvolvimento, gerada na inicialização, com as mesmas validações (assinatura, `exp`, `iss`, `aud`).

B) A criação da conta não devolve tokens e o app faz login logo em seguida. Isso exige a rota de login, que só chega na U4.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, que já estava prevista na Units Generation.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 9
Como calcular o hash do próprio registro de aceite (CRED-03)?

A) SHA-256 sobre um JSON canônico, com as chaves em ordem alfabética e sem espaços: `accountId`, `acceptedAt` (ISO 8601 UTC), `documentHash`, `documentType`, `documentVersion` e `id`. O formato canônico fica versionado (`recordHashVersion: 1`) para permitir mudar no futuro sem invalidar os registros antigos.

B) SHA-256 da concatenação dos campos separados por `|`

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque o JSON canônico evita ambiguidades de separador e o teste de ida e volta (PBT-02) é direto.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 10
Qual horário de aceite vale na prova?

A) O horário em que o backend recebe o aceite. O app envia o aceite assim que a pessoa toca em "Aceitar", e o backend guarda no rascunho tipo, versão e horário do servidor. Na criação da conta, esses dados viram o registro imutável.

B) O horário informado pelo app, validado para não estar no futuro nem ter mais de 24 horas

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque o relógio do aparelho pode ser alterado, e o horário do servidor é a prova mais confiável.

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Question 11
Como as telas de cadastro são organizadas no app?

A) Uma tela por etapa, na ordem dados pessoais, endereço, celular, código, senha e aceites, com barra de progresso. "Voltar" mantém os dados preenchidos. Cada etapa é salva no rascunho ao avançar.

B) Um formulário único com rolagem

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque atende a CAD-03 (voltar sem perder dados) e a CAD-05 (retomar do ponto salvo).

[Answer]: A (resposta no chat: "aceitar todas as sugestões")

## Etapas de execução

- [x] 1. Ler as histórias da U2, o `requirements.md`, o `component-methods.md` e as regras da U1
- [x] 2. Gerar `aidlc-docs/construction/u2-cadastro/functional-design/domain-entities.md`: rascunho, código do celular, documento de consentimento, registro de aceite, conta, entrada de histórico, contador de taxa e tabelas
- [x] 3. Gerar `business-rules.md` com as regras de cada história e os valores escolhidos acima, incluindo os cenários negativos e de abuso
- [x] 4. Gerar `business-logic-model.md` com os fluxos: rascunho, código do celular, aceite, criação da conta (S1, com compensação e concorrência) e middleware JWT
- [x] 5. Definir os contratos da API `/v1` da U2 (rotas, cabeçalhos, schemas de entrada e saída e `code` de cada erro) e as interfaces de `account` e `auth` que a U3 e a U4 vão usar
- [x] 6. Gerar `frontend-components.md`: telas M1, navegação, estado do formulário e integração com a API
- [x] 7. Identificar as propriedades testáveis (PBT-01)
- [x] 8. Avaliar a conformidade das extensões
