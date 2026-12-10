# Personas

As personas abaixo vêm do `vision.md` (Target Users) e do `requirements.md`. A pessoa física é a única que usa o app. As outras três aparecem nas histórias como beneficiárias e nas seções técnicas dos cards.

---

## P1: Ana, pessoa física que abre conta pelo celular

- **Quem é:** maior de 18 anos, quer abrir uma conta em um app financeiro usando só o celular.
- **Objetivo:** terminar o cadastro em poucos minutos e saber com clareza se a conta foi aprovada.
- **Dores hoje (do `vision.md`):** cadastros longos, confusos ou que pedem a mesma informação mais de uma vez. A pessoa abandona no meio.
- **O que espera do app:**
  - pedir cada dado uma vez só
  - mostrar sempre em que passo ela está
  - continuar de onde parou
  - dar uma resposta clara sobre a conta
- **Situações cobertas pelas histórias:**

| Situação | Descrição | Histórias principais |
|---|---|---|
| Primeiro acesso | Faz o cadastro completo de uma vez e é aprovada | CAD, CRED, KYC, AUT-01, AUT-06 |
| Retomada | Sai no meio do cadastro e volta mais tarde (antes da senha pelo rascunho, depois pela conta) | CAD-05, AUT-04 |
| Em análise | Fica aguardando e recebe um push com o resultado | KYC-06, NOT-02 |
| Negada | Recebe a negação e quer tentar de novo | KYC-06, KYC-08 |
| Bloqueada | Erra a senha várias vezes seguidas | AUT-05 |

---

## P2: Marina, analista de compliance e risco

- **Quem é:** responsável pela conformidade com a LGPD e pelas regras de prevenção à fraude e à lavagem de dinheiro.
- **Objetivo:** ter prova verificável de cada aceite e o histórico completo do resultado de cada validação de identidade, para disputas e auditorias.
- **Dores:**
  - aceites registrados sem a versão exata do documento
  - status alterados sem registro de quem mudou e quando
  - dados pessoais guardados além do necessário
- **O que espera:**
  - registros de aceite imutáveis, com hash
  - histórico de status com origem
  - nenhuma imagem de documento guardada pela empresa
- **Aparece em:** CRED-03, CRED-04, KYC-03, KYC-07, KYC-08.

---

## P3: Rafael, desenvolvedor da Luby

- **Quem é:** desenvolvedor de um dos times da Luby que vai reaproveitar o fluxo em outros apps financeiros.
- **Objetivo:** pegar o onboarding pronto, configurar por ambiente e integrar sem refazer a validação de identidade nem a prova de aceite.
- **Dores:** cada projeto remonta o onboarding KYC do zero (`vision.md`, Today Statement).
- **O que espera:**
  - módulos separados por domínio
  - parâmetros configuráveis por ambiente (prazos, mocks)
  - mocks para testar sem depender da Didit
  - critérios de aceitação que viram testes automatizados
- **Aparece em:** seções técnicas dos cards, principalmente KYC-03, KYC-04, KYC-08 e AUT-05.

---

## P4: Paulo, operador de plantão

- **Quem é:** pessoa do time que recebe os alarmes e age em incidentes e deploys.
- **Objetivo:** saber rápido quando algo quebra (webhook rejeitado, Didit fora do ar, falhas de login em massa, conta parada sem resultado) e conseguir voltar uma versão ruim.
- **Dores:** alarmes sem contexto, logs com dados pessoais e rollback manual demorado.
- **O que espera:**
  - alarmes ligados ao processo de resposta a incidentes
  - logs estruturados sem dados pessoais
  - deploy blue/green com rollback rápido
- **Aparece em:** seções técnicas dos cards, principalmente KYC-03, KYC-04, NOT-02, AUT-01 e AUT-05.

---

## Mapa persona e histórias

| História | P1 Ana | P2 Marina | P3 Rafael | P4 Paulo |
|---|---|---|---|---|
| CAD-01 a CAD-05 | Principal | | Técnica | |
| CRED-01, CRED-02 | Principal | Beneficiária | | |
| CRED-03 | | Principal | Técnica | |
| CRED-04 | Principal | Beneficiária | Técnica | |
| KYC-01, KYC-02 | Principal | | Técnica | Técnica |
| KYC-03, KYC-04 | Beneficiária | Beneficiária | Técnica | Técnica |
| KYC-05 | Principal | | | |
| KYC-06 | Principal | | Técnica | |
| KYC-07 | | Principal | | Técnica |
| KYC-08 | Principal | Beneficiária | Técnica | |
| NOT-01, NOT-02 | Principal | | | Técnica |
| AUT-01 a AUT-06 | Principal | | Técnica | Técnica |
