# Dependências entre unidades

## Matriz

A linha depende da coluna.

| De / Para | U1 Plataforma | U2 Cadastro | U3 KYC | U4 Acesso |
|---|---|---|---|---|
| U1 Plataforma | — | | | |
| U2 Cadastro | Esqueletos, db, http, config, `packages/shared`, Docker Compose | — | | |
| U3 KYC | Esqueletos, outbox, jobs, worker, resilience | Conta criada, middleware JWT, tokens na criação | — | |
| U4 Acesso | Esqueletos, Cognito, resilience | `createIdentity`, middleware JWT | `getMyAccount` com `nextStep` | — |

Não há ciclos. A ordem U1, U2, U3, U4 respeita todas as dependências.

## Contratos entre unidades

| Contrato | Quem entrega | Quem usa | Forma |
|---|---|---|---|
| Esqueleto HTTP (validação, erros RFC 9457, ID de correlação, rate limiting) | U1 | U2, U3, U4 | Componente P1 |
| Configuração e trava de mock em produção | U1 | U2 (código simulado), U3 (mock de KYC) | Componente P2 |
| Transação e migrações | U1 | U2, U3, U4 | Componente P3 |
| Outbox e jobs com trava | U1 | U3 | Componentes P4 e P5 |
| `account.existsByCpf`, `createAccount` | U2 | U3, U4 | Interface do módulo `account` |
| Middleware `authenticate` e emissão de tokens | U2 | U3, U4 | Interface do módulo `auth` |
| `account.applyKycDecision`, `getMyAccount` (`nextStep`) | U3 | U4 | Interface do módulo `account` |
| Rotas e schemas da API `/v1` | Cada unidade nas suas rotas | App | Definidos no Functional Design de cada unidade |

## Testar cada unidade sozinha

- **Ambiente local:** PostgreSQL em Docker Compose e adapters de mock para Didit, Cognito e Expo.
- **U3 sem a U4:** a U3 é testada com contas criadas pela U2 ou por dados preparados. Os tokens vêm da criação da conta, sem depender do login da U4.
- **U4 com status variados:** a U4 é testada com contas em cada status, criadas por dados preparados.
- **Serviços reais:** os adapters reais (Cognito, Didit sandbox, Expo) são ativados por configuração, contra o ambiente AWS criado na U1.

## Riscos de dependência

| Risco | Efeito | Mitigação |
|---|---|---|
| A U1 atrasa | Todas as unidades atrasam | Começar as partes de U2 que só precisam do ambiente local (domínio, testes) assim que o esqueleto existir, sem esperar a infraestrutura AWS |
| Módulos `account` e `auth` divididos entre unidades | Mudanças de interface na U3 ou na U4 afetam o que a U2 entregou | As interfaces de `account` e `auth` ficam definidas no Functional Design da U2, para as três fatias |
| Domínio e certificado ainda não definidos | ALB sem HTTPS e webhook da Didit sem URL pública | Decidir no Infrastructure Design da U1 |
