# Luby - AI-DLC Workshop Vision: Onboarding com KYC em app mobile (Projeto 3)

## Selected Use Case

- **Use Case Name:** Abertura de conta pessoa física com validação de identidade (KYC) em app mobile
- **Context:** Um app financeiro para iOS e Android precisa abrir contas de pessoas físicas de forma 100% digital, com validação de documento e prova de vida por um provedor de KYC (Didit) e conformidade com as regras de prevenção à fraude. Projeto greenfield, com fluxo real já especificado pela Luby.
- **Why this use case was selected:** O onboarding é o primeiro contato do cliente com qualquer app financeiro e aparece em vários projetos da Luby. Junta app mobile, backend na AWS e integração com SDK de terceiro, e tem um resultado claro para validar: conta aprovada ou negada.

## Discarded Use Cases

- **Abertura de conta pessoa jurídica (KYB)** - depende da conta PF aprovada e adiciona documentos da empresa; fica para uma próxima etapa.
- **Análise manual no backoffice dos casos em revisão** - exige um painel administrativo, que é o foco de outro grupo.

---

## VISION STATEMENT

### Today Statement

Hoje, pessoas que querem abrir conta em um app financeiro têm que passar por um cadastro longo, que pede a mesma informação mais de uma vez, quando precisam ser aprovadas no celular. Já as empresas têm que validar identidade, checar prevenção à lavagem de dinheiro e guardar prova dos aceites, e cada projeto da Luby remonta esse fluxo do zero. Clientes e times precisam de um jeito de abrir conta que seja curto para a pessoa, rigoroso para a empresa e reaproveitável entre apps.

### How Might We

Como podemos permitir que uma pessoa abra uma conta pelo celular em poucos minutos, com identidade validada e aceites comprovados, de um jeito que a Luby reaproveite em qualquer app financeiro?

### North Star

Implantar o fluxo reutilizável de abertura de conta PF com KYC (Didit) em iOS e Android em até 3 meses, para reduzir o tempo de montagem de um onboarding KYC em um novo projeto de [baseline TBD] para [meta TBD] e manter 100% dos aceites com prova verificável, com o objetivo de acelerar a entrega de apps financeiros da Luby com conformidade desde o primeiro dia.

### Problem Statement

Hoje, quem quer abrir conta em um app financeiro abandona o cadastro quando o processo é longo, confuso ou pede a mesma informação mais de uma vez (taxa de abandono atual: TBD). Do lado da empresa, a validação de identidade é obrigatória e precisa ser confiável: documento, prova de vida e checagens de prevenção à lavagem de dinheiro. A empresa também precisa guardar a prova de que o cliente aceitou os termos. Juntar tudo isso num fluxo curto e seguro no celular é onde os projetos costumam perder tempo.

### Core Problem

A abertura de conta precisa ser ao mesmo tempo simples para a pessoa e rigorosa para a empresa. Falta um fluxo padrão que colete os dados, integre a validação de identidade pelo SDK do provedor, registre os aceites com prova e devolva uma resposta clara.

### Target Users

- **Pessoas físicas que querem abrir conta pelo celular**, que precisam de um cadastro rápido e de uma resposta clara. O fluxo não atende pessoas jurídicas (KYB fica fora do escopo).
- **Time de compliance e risco da empresa**, que precisa da validação de identidade e da prova dos aceites.
- **Times de desenvolvimento da Luby**, que reaproveitam o fluxo em outros apps financeiros.

### Desired Outcome

- Coleta dos dados pessoais (nome, CPF, data de nascimento, e-mail, renda mensal), endereço e celular confirmado por código.
- Criação de senha e aceite dos Termos de uso e da Política de privacidade, registrados com versão, data e hora e hash (SHA-256) do documento aceito.
- Validação de identidade pelo SDK da Didit (foto do documento e prova de vida por selfie), com o backend guardando só o resultado e o identificador do processo.
- Resposta ao cliente: conta aprovada, negada ou em análise.
- Conta aprovada leva a uma tela inicial, e a pessoa passa a entrar com CPF e senha.

### Success Vision

Uma pessoa baixa o app, preenche seus dados, tira a foto do documento e a selfie, e em poucos minutos recebe a resposta. Se aprovada, cai direto na tela inicial e, nas próximas vezes, entra com CPF e senha. A empresa tem a prova de cada aceite e o resultado da validação, sem guardar as imagens do documento, que ficam com o provedor de KYC.

### Unique Value

- Fluxo de abertura de conta reutilizável nos apps financeiros da Luby.
- Validação de identidade com provedor especializado, sem a empresa armazenar imagens de documento.
- Prova verificável dos aceites (hash do documento e do registro), útil em disputas e auditorias.
- Mesma experiência no iOS e no Android.

### Success Criteria

- **Fluxo completo:** do primeiro dado até a tela inicial, em ambiente de sandbox, nos dois resultados (aprovado e negado).
- **Validação de identidade:** resultado da Didit recebido e refletido no status da conta em 100% dos testes.
- **Aceites:** 100% dos aceites gravados com versão, data e hora e hash do documento.
- **Login:** conta aprovada entra com CPF e senha; conta negada ou em análise não acessa a tela inicial.
- **Tempo de cadastro:** TBD - tempo do início do cadastro até a resposta, a medir nos testes do workshop.

---

## Technical Context

- **Projeto:** greenfield.
- **Nuvem:** AWS. Candidato a avaliar no workshop: Amazon Cognito para usuários e login.
- **App:** iOS e Android com a mesma interface.
- **Pré-requisito antes do workshop:** conta de sandbox da Didit com as credenciais e o SDK mobile testados.
- **Regras de referência:** CPF é a credencial de login; acesso bloqueado após tentativas erradas; proteção contra robôs no cadastro e no login (pode ficar como extensão).
- **Fora do escopo do workshop:** conta PJ (KYB), análise manual dos casos em revisão, biometria no login e recuperação de senha.
- **Stack, padrões e exemplos de código:** ver tech-env.md (a ser finalizado pelo time de engenharia).

## Open Questions

- Taxa de abandono atual do cadastro: TBD.
- Baseline e meta do tempo de montagem de um onboarding KYC: TBD. Sugestão: medir no próximo projeto da Luby com onboarding.
- Meta do tempo de cadastro (início até a resposta): TBD, a medir nos testes do workshop.
