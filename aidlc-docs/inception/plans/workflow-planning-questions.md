# Workflow Planning Questions

## Question 1
O escopo estimado (até 105 h) passa da capacidade do workshop (cerca de 64 h) em até 41 h. Como ajustar?

A) **Preparação antes do workshop.** Setup dos projetos, Terraform base (state, VPC, RDS, ECS, ALB, Cognito, segredos), pipeline de PR, sandbox da Didit e build Android ficam prontos antes do workshop. Isso soma cerca de 41 h dos 49 h técnicos. No workshop, o time faz as 24 histórias, o deploy blue/green, a observabilidade e o e2e.

B) **Reduzir o escopo do workshop.** O workshop entrega o núcleo do fluxo: CAD, CRED, KYC-01 a KYC-05, AUT-01 e AUT-06, mais o e2e. As demais histórias (KYC-06 a KYC-08, NOT, AUT-02 a AUT-05) ficam para depois. Os requisitos continuam aprovados e só a ordem de entrega muda.

C) **Ampliar o workshop.** Mais dias ou mais pessoas, mantendo o escopo inteiro.

D) **Combinar A e B.** Preparação antes do workshop e escopo reduzido, deixando folga para imprevistos.

X) Other (please describe after [Answer]: tag below)

[Answer]: X: "Aprovado mesmo com excesso de capacidade". O escopo completo é mantido e o risco de capacidade é aceito pelo usuário.
