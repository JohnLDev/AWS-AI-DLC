# NFR Requirements Plan: U2 Cadastro e credenciais

A U2 herda os requisitos da U1: stack, metas de disponibilidade e latência, logs sem dados pessoais, WAF, timeouts, cobertura de 80% e PBT. Este plano trata só do que é novo na U2:
- criptografia dos dados pessoais
- tokens JWT
- segredos de HMAC
- desempenho da criação da conta
- bibliotecas do formulário no app

Cada pergunta indica a opção que recomendo.

## Perguntas

## Question 1
Como proteger os dados pessoais guardados (CPF, nome, nascimento, e-mail, renda, endereço, celular)?

A) Criptografia do RDS em repouso (KMS) e TLS (U1), roles de banco com privilégio mínimo e dados pessoais fora dos logs e do outbox. Sem criptografia campo a campo.

B) Igual à A, mais criptografia campo a campo na aplicação (envelope encryption com KMS) para nome, e-mail, renda, endereço e celular. O CPF fica com um HMAC para busca. Protege mais contra vazamento do banco, mas exige KMS no caminho de cada leitura e complica as buscas.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A no workshop, com a B registrada como evolução para produção, para o jurídico e o compliance avaliarem junto com a residência de dados.

[Answer]: A (resposta no chat: "aceite as recomendações")

## Question 2
Qual biblioteca usar para validar e emitir JWT (middleware `jwt` e mock do Cognito)?

A) **jose**: JWKS remoto com cache, verificação de `exp`, `iss` e `aud`, e algoritmos fixados (só RS256). Sem dependências nativas.

B) **jsonwebtoken** com **jwks-rsa**

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, por ser mantida, tipada e cobrir JWKS e emissão no mock com a mesma biblioteca.

[Answer]: A (resposta no chat: "aceite as recomendações")

## Question 3
Onde ficam os segredos de HMAC (código do celular e contadores de taxa), e como eles são trocados?

A) Dois segredos diferentes no Secrets Manager (`PHONE_CODE_PEPPER` e `RATE_LIMIT_PEPPER`), com no mínimo 32 bytes aleatórios e sem valor padrão. No `local`, eles vêm do `.env`. A troca é manual e documentada. Trocar um segredo invalida só os códigos em andamento ou zera as janelas de contagem, o que é aceitável.

B) Rotação automática do Secrets Manager a cada 30 dias, aceitando dois segredos durante a transição

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque o efeito da troca é pequeno e passageiro.

[Answer]: A (resposta no chat: "aceite as recomendações")

## Question 4
Qual é a meta de tempo de resposta da criação da conta? Ela chama o Cognito duas vezes e a Pwned Passwords uma vez, e por isso fica fora da meta geral de p95 abaixo de 500 ms.

A) `POST /v1/accounts` com p95 abaixo de 3 s e `POST /v1/password-checks` com p95 abaixo de 1,5 s. As demais rotas da U2 seguem a meta da U1.

B) Sem meta específica

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, que é mensurável no workshop e cabe nos timeouts (Cognito 5 s, Pwned Passwords 2 s).

[Answer]: A (resposta no chat: "aceite as recomendações")

## Question 5
Quais bibliotecas usar nos formulários do app?

A) **react-hook-form** com o resolver de **zod**. Os schemas de dados pessoais, endereço e celular ficam em `packages/shared` e são usados pelo app e pelo backend. As máscaras (CPF, data, celular, CEP, reais) são funções próprias em `packages/shared`, com testes de ida e volta.

B) Estado local do React e validação manual, sem bibliotecas

C) A opção A, com uma biblioteca de máscara de terceiros (por exemplo, `react-native-mask-input`)

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. As regras ficam iguais nos dois lados, e as máscaras próprias evitam uma dependência e ganham testes de propriedades.

[Answer]: A (resposta no chat: "aceite as recomendações")

## Question 6
Como guardar a senha no mock do Cognito (ambiente `local`)?

A) scrypt do Node (`node:crypto`) com salt aleatório, só em memória. Nada é gravado em disco.

B) Senha em texto puro na memória, já que é só um mock

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A, porque mantém o hábito seguro sem custo (SECURITY-12) e não adiciona dependências.

[Answer]: A (resposta no chat: "aceite as recomendações")

## Etapas de execução

- [x] 1. Ler o functional design da U2 e os NFRs da U1
- [x] 2. Gerar `aidlc-docs/construction/u2-cadastro/nfr-requirements/nfr-requirements.md` com segurança, desempenho, confiabilidade, LGPD e usabilidade específicos da U2
- [x] 3. Gerar `tech-stack-decisions.md` com as bibliotecas novas e o motivo de cada uma
- [x] 4. Avaliar a conformidade das extensões
