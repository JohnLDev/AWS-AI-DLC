# Instruções dos testes unitários e de propriedades
Os testes unitários foram escritos junto de cada unidade na Code Generation. Esta etapa só os executa.
## Executar
```bash
npm test                                   # os 3 workspaces, com cobertura (mínimo de 80% de linhas)
npm test --workspace services/backend      # só o backend
npm test --workspace packages/shared       # só o shared
npm test --workspace apps/mobile           # só o app
```
Para um arquivo ou um grupo, direto no workspace:
```bash
cd services/backend && npx jest tests/unit/u4-access-flow --coverage=false
cd apps/mobile && npx jest __tests__/auth.test.tsx --coverage=false
```
## Testes de propriedades (fast-check)
Cada execução imprime a seed (`[fast-check] seed=...`). Para reproduzir uma falha, use `FC_SEED=<seed> npm test`. Para um número maior de rodadas, use `FC_NUM_RUNS=600`.
Propriedades cobertas: soma de meses de calendário e `nextStep` total (U3), máquina de estados e histórico (U3), idempotência (U3), assinatura do webhook (U3), escada, reserva e devolução do bloqueio (U4), reservas concorrentes (U4), rotação e reuso do refresh token (U4) e igualdade das respostas com e sem conta (U4).
## Resultado esperado
| Workspace | Suítes | Testes | Cobertura de linhas |
|---|---|---|---|
| `packages/shared` | 7 | 92 | 98,99% |
| `services/backend` | 22 | 464 | 97,54% |
| `apps/mobile` | 8 | 126 | 96,98% |
| **Total** | **37** | **682** | |
Falhas esperadas: nenhuma. O limite global é 80% de linhas.
## Onde ficam os relatórios
- Cobertura em texto no terminal e em `coverage/` de cada workspace (`lcov-report/index.html`).
- Os arquivos de infraestrutura que só rodam na integração (adapters PostgreSQL, composição e entradas) ficam fora da cobertura unitária e são exercitados pelos testes de integração.
## Se um teste falhar
1. Leia a saída e o nome do teste (os nomes citam a regra, por exemplo `R-LCK` ou `AUT-05`).
2. Reproduza só aquele arquivo com `--coverage=false`.
3. Em testes de propriedades, copie a seed da saída e rode com `FC_SEED`.
4. Corrija o código, não o teste, a menos que a regra de negócio tenha mudado (e então atualize o design e registre no `audit.md`).
5. Rode o workspace inteiro uma vez antes de seguir.
## Cuidados no app
- RNTL 14 é assíncrono: `render`, `fireEvent` e `waitFor` precisam de `await`.
- Não rode duas execuções do Jest ao mesmo tempo no mesmo log: saídas misturadas parecem falhas.
