# Story Clarification Questions

Três respostas do `story-generation-plan.md` precisam de detalhe antes da geração.

## Question C1
Na Question 2 você respondeu "Conceito S.M.A.R.T". As letras S (específica), M (mensurável, com valores nos critérios Gherkin), A (atingível) e R (relevante, ligada a um requisito ou critério do vision) se aplicam direto. O que o T (temporal) significa para uma história?

A) Cada história tem um tamanho estimado (P, M ou G) e cabe em até meio dia de trabalho de uma pessoa

B) Cada história é associada ao dia do workshop em que deve ficar pronta (dia 1 ou dia 2)

C) Sem T: usar só S, M, A e R

X) Other (please describe after [Answer]: tag below)

[Answer]: A (resposta no chat)

## Question C2
Na Question 4 você escolheu todas as personas, incluindo operação e plantão. Na Question 5, os requisitos técnicos ficam numa seção do card. A persona de operação ganha histórias próprias?

A) Sim. Histórias próprias de operação para alarmes, resposta a incidente, deploy blue/green e rollback.

B) Não. A persona de operação aparece só nas seções técnicas dos cards de outras histórias.

X) Other (please describe after [Answer]: tag below)

[Answer]: B (resposta no chat)

## Question C3
Modelo proposto para o card de cada história:

- **ID e título**, por exemplo `KYC-03: Receber o resultado da Didit`
- **Épico**
- **Persona**
- **História:** Como [persona], quero [ação], para [benefício]
- **Requisitos de origem:** FR-xx, NFR-xx
- **Critérios de aceitação (Gherkin):** cenários positivos e negativos, incluindo os casos de abuso
- **Critérios de aceitação de workshop (Gherkin):** comportamento com mock, quando houver
- **Seção técnica:** segurança, resiliência, integrações e candidatos a testes baseados em propriedades
- **SMART:** conforme a resposta da C1

O modelo está bom?

A) Sim

X) Other (please describe after [Answer]: tag below)

[Answer]: A: "Está bom"
