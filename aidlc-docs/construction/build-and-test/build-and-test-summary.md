# Resumo de Build and Test
Data: 2026-12-11. Cobre as 4 unidades (U1 local, U2, U3 e U4). A infraestrutura AWS (U1b) ainda não existe, então tudo que depende dela está listado como pendente.
## Build
| Item | Resultado |
|---|---|
| Ferramenta | npm 11 workspaces, Node 26.15.0, TypeScript 6.0.3 |
| Build do shared e do backend | **Sucesso**, cerca de 4 s, sem avisos |
| Artefatos | `packages/shared/dist`, `services/backend/dist/src`, `services/backend/dist/scripts` (inclui `kyc-smoke.js`) |
| Migrações 001 a 004 | Aplicadas no PostgreSQL local, idempotentes |
| Prettier, lint e typecheck | **Limpos** nos 3 workspaces |
| Imagem Docker do backend | **Sucesso no pipeline `pr`** (build e Trivy), commit `657e3a4`. Não construída localmente nesta rodada |
| Build do app (iOS simulador) | Sucesso na U2. Com os módulos nativos novos da U3, o build local foi interrompido a pedido do usuário. O de aparelho físico ficou parado no Modo Desenvolvedor |
## Testes
### Unitários e de propriedades
| Workspace | Suítes | Testes | Falhas | Cobertura de linhas |
|---|---|---|---|---|
| `packages/shared` | 7 | 92 | 0 | 98,99% |
| `services/backend` | 22 | 464 | 0 | 97,54% |
| `apps/mobile` | 8 | 126 | 0 | 96,98% |
| **Total** | **37** | **682** | **0** | meta de 80% atendida |
### Integração (PostgreSQL)
| Item | Resultado |
|---|---|
| Suítes | 4 (`platform`, `u2`, `u3`, `u4`) |
| Testes | 53 passaram, 0 falhas |
### Desempenho
**Não executados.** As metas dependem do ambiente na AWS. O roteiro (metas, cenários e script k6) está em `performance-test-instructions.md`.
### Contrato
- Didit, Expo Push e Cognito com fakes: **passaram** dentro de `npm test`.
- Contra os serviços reais: **não executados** (`npm run kyc:smoke` aguarda autorização do usuário; webhook e Cognito reais dependem da U1b).
### Segurança
- `npm audit --omit=dev --audit-level=high`: **sem vulnerabilidade alta ou crítica** (20 moderadas, em ferramentas do Expo e do Jest).
- Trivy (repositório e imagem) e SBOM no pipeline `pr`: **passaram** (`security` e `quality` verdes no commit `657e3a4`).
- Testes de abuso automatizados (IDOR, forja do webhook, enumeração de CPF, bloqueio concorrente, reuso de refresh token e dados sensíveis em log): **passaram**.
- Pendentes, dependentes da U1b: RT-20 (reuso no Cognito real), RT-21 (tempo igual com e sem conta), webhook com o WAF e alarmes. A varredura de segredos no pipeline segue adiada.
### Ponta a ponta
- Appium iOS: U2 passou (11 cenários). U3 e U4: **escritos, não executados**. Android: pendente (JDK 17).
- Workflow `e2e-native` do GitHub: **falha em todos os pushes recentes, inclusive nos que só mudam documentação** (a primeira execução do Android da U2 também nunca foi analisada). Não é um defeito do código novo, mas a causa não foi investigada e o workflow não protege nada até ser corrigido.
- Aparelho físico (E2E-01 a E2E-03): **não executados** (falta o Modo Desenvolvedor e a validação com a Didit real).
## Pendências que impedem declarar o produto pronto
| Item | Por quê | Quem destrava |
|---|---|---|
| U1b: infraestrutura AWS (Terraform, Cognito, CloudFront, WAF, RDS, pipeline de deploy) | Sem ela, nada roda na AWS | Decisões das 7 perguntas da U1 e implementação |
| `npm run kyc:smoke` | Confirma o contrato real da Didit | Autorização do usuário |
| Appium da U3 e da U4 no simulador, e o `e2e-native` do GitHub | Prova o fluxo no app nativo | Pedido do usuário para executar |
| Android (build e Appium) | JDK 17 ausente | Instalar o JDK 17 |
| Aparelho físico e push real | Modo Desenvolvedor, `projectId` do Expo, APNs e FCM | Usuário |
| Cognito: rotação, `PreventUserExistenceErrors`, fluxos, RT-20 e RT-21 | Premissas do design sobre o `RevokeToken` e a sessão de tokens | U1b e Build and Test na AWS |
| Desempenho | Metas medidas no ambiente real | U1b |
| Jurídico: fluxos internacionais da Didit e do Expo, e retenção | NFR-SEC-14 | Equipe jurídica |
## Situação geral
| Item | Situação |
|---|---|
| Build | **Sucesso** |
| Testes automatizados (unitário, propriedades, integração, contrato com fakes) | **Todos passam** (735 testes) |
| Desempenho, E2E nativo da U3 e da U4, aparelho físico, Cognito e Didit reais | **Não executados** (ver pendências) |
| Pronto para Operations | **Parcial.** O código das 4 unidades está validado localmente. A Operations (implantação e monitoramento) depende da U1b e das conferências acima. |
