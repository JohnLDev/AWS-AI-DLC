# Story Generation Plan

Plano para transformar `aidlc-docs/inception/requirements/requirements.md` em histórias de usuário e personas. Responda às perguntas da seção "Perguntas" antes da geração.

## Abordagens de organização

| Abordagem | Como organiza | Vantagem | Desvantagem |
|---|---|---|---|
| Jornada do usuário | Segue o fluxo: cadastro, aceites, KYC, resultado, login | Espelha o teste e2e e é fácil de seguir | Regras transversais (bloqueio, mock) ficam espalhadas |
| Funcionalidade | Agrupa por capacidade: cadastro, KYC, autenticação, notificação | Mapeia bem para módulos do backend | Perde a visão do fluxo ponta a ponta |
| Persona | Agrupa por quem se beneficia | Deixa claro o valor para cada stakeholder | O cliente concentra quase todas as histórias |
| Domínio | Agrupa por contexto de negócio: identidade, consentimento, KYC, acesso | Alinha com o monólito modular | Menos intuitivo para quem não conhece o design |
| Épicos | Épicos com histórias filhas | Dá visão de alto nível e detalhe ao mesmo tempo | Mais estrutura para manter |

Um híbrido comum aqui seria épicos pela jornada do usuário, com as regras transversais (bloqueio, mock, segurança) em épicos próprios.

## Perguntas

## Question 1
Como organizar as histórias?

A) Épicos pela jornada do usuário (cadastro, aceites, KYC, resultado, login e retomada), com épicos separados para regras transversais (bloqueio, mock, operação)

B) Só pela jornada do usuário, sem épicos

C) Por funcionalidade (cadastro, KYC, autenticação, notificação)

D) Por domínio (identidade, consentimento, KYC, acesso)

X) Other (please describe after [Answer]: tag below)

[Answer]: X: "Épico por funcionalidade" (épicos organizados por funcionalidade)

## Question 2
Qual o tamanho de cada história?

A) Pequena: um comportamento por história (por exemplo, "bloqueio após 3 tentativas" separado de "desbloqueio automático")

B) Média: uma capacidade por história, com vários critérios de aceitação (por exemplo, "bloqueio progressivo" inteiro)

X) Other (please describe after [Answer]: tag below)

[Answer]: X: "Conceito S.M.A.R.T" (detalhe em story-clarification-questions.md)

## Question 3
Qual formato para os critérios de aceitação?

A) Gherkin (Dado / Quando / Então), fácil de converter em teste

B) Lista de verificação em texto simples

X) Other (please describe after [Answer]: tag below)

[Answer]: A: "Gherkin"

## Question 4
Quais personas devem ser criadas?

A) Só a pessoa física que abre conta, com variações de situação (primeiro acesso, retomada, negada, bloqueada)

B) Pessoa física, analista de compliance e risco, e desenvolvedor da Luby que reaproveita o fluxo

C) As da opção B, mais o time de operação e plantão (alarmes, incidentes, deploy)

X) Other (please describe after [Answer]: tag below)

[Answer]: C: "Todas sugeridas"

## Question 5
Como tratar os requisitos que não são de usuário final (webhook, consulta periódica, alarmes, deploy blue/green)?

A) Como histórias de sistema ou de operação, com persona técnica (por exemplo, "Como operador de plantão, quero...")

B) Como restrições anexadas às histórias de usuário, sem histórias próprias

C) Fora das histórias. Ficam só no `requirements.md` e voltam no NFR Design.

X) Other (please describe after [Answer]: tag below)

[Answer]: X: "Deixar em seções separadas no 'card'" (seção técnica dentro de cada história)

## Question 6
Os casos de abuso (bloqueio proposital de terceiros, enumeração de CPF, repetição de webhook, tentativas repetidas de KYC, mock em produção) viram histórias?

A) Sim, como histórias de abuso ("Como atacante, eu tento... e o sistema impede...")

B) Não como histórias. Viram critérios de aceitação negativos nas histórias afetadas.

X) Other (please describe after [Answer]: tag below)

[Answer]: B: "Critérios negativos"

## Question 7
As histórias do mock de KYC (decisão pelo último dígito do CPF) e do código de celular simulado entram junto com as do fluxo real?

A) Sim, num épico próprio "Ambiente de workshop", marcado como não disponível em produção

B) Não. Ficam só como critérios de aceitação técnicos nas histórias de KYC e de celular.

X) Other (please describe after [Answer]: tag below)

[Answer]: B: "Não, deixar como critério de aceite"

## Question 8
Em que idioma as histórias são escritas?

A) Português (o código continua em inglês, como no `tech-env.md`)

B) Inglês

X) Other (please describe after [Answer]: tag below)

[Answer]: A: "pt-br"

## Decisões consolidadas

- **Organização:** épicos por funcionalidade:
  - CAD, Cadastro (FR-01 a FR-03)
  - CRED, Credenciais e aceites (FR-04 a FR-06)
  - KYC, Validação de identidade (FR-07 a FR-10 e FR-16)
  - NOT, Notificação (FR-11)
  - AUT, Autenticação e acesso (FR-12 a FR-15)
- **Tamanho (SMART):** cada história é específica, mensurável (valores nos critérios Gherkin), atingível, relevante (ligada a FR/NFR) e temporal. Temporal quer dizer tamanho P, M ou G, e cada história cabe em até meio dia de trabalho de uma pessoa. Uma história maior que isso é dividida.
- **Critérios:** Gherkin, com cenários positivos e negativos. Os casos de abuso viram critérios negativos.
- **Mock e celular simulado:** critérios de aceitação de workshop dentro das histórias de KYC e de celular.
- **Personas:** pessoa física (com situações), analista de compliance e risco, desenvolvedor da Luby e operador de plantão. Compliance, desenvolvimento e operação aparecem como beneficiários e nas seções técnicas dos cards, sem histórias próprias.
- **Requisitos técnicos:** seção técnica no card de cada história.
- **Card:** ID e título, épico, persona, história, requisitos de origem, critérios Gherkin, critérios de workshop, seção técnica e SMART.
- **Idioma:** pt-br.

## Etapas de execução

- [x] 1. Ler `requirements.md`, `vision.md` e `tech-env.md`
- [x] 2. Gerar `aidlc-docs/inception/user-stories/personas.md` com as personas escolhidas na Question 4
- [x] 3. Definir os épicos ou grupos conforme a Question 1
- [x] 4. Escrever as histórias no formato "Como [persona], quero [ação], para [benefício]", no tamanho da Question 2 e no idioma da Question 8
- [x] 5. Escrever os critérios de aceitação no formato da Question 3, incluindo caminhos de erro
- [x] 6. Tratar requisitos técnicos, casos de abuso e mock conforme as Questions 5, 6 e 7
- [x] 7. Referenciar em cada história os requisitos de origem (FR-xx, NFR-xx)
- [x] 8. Montar a tabela de rastreabilidade: requisito para história, e persona para história
- [x] 9. Verificar cada história pelos critérios INVEST (Independente, Negociável, Valiosa, Estimável, Pequena, Testável)
- [x] 10. Verificar que todo FR-01 a FR-16 tem pelo menos uma história
- [x] 11. Gerar `aidlc-docs/inception/user-stories/stories.md`
- [x] 12. Avaliar a conformidade das extensões (Security, Resiliency, PBT) nas histórias geradas
