# Instruções dos testes de integração
## Objetivo
Verificar as interações reais com o PostgreSQL: migrações, transações, travas, concorrência, outbox e as rotas HTTP montadas pela composição real (`composeApi`), com os mocks de identidade, Didit e push.
## Preparar o ambiente
```bash
docker compose up -d                    # PostgreSQL 18.7 em 127.0.0.1:5432
# opcional, para outro banco: export TEST_DATABASE_URL=postgres://usuario:senha@host:5432/banco
```
As suítes aplicam as migrações sozinhas. Sem banco disponível, elas avisam e pulam (não falham), então confira que o aviso não apareceu.
## Executar
```bash
npm run test:integration                # 4 suítes, em série (--runInBand)
cd services/backend && npx jest -c jest.integration.config.js --runInBand tests/integration/u4   # uma suíte
```
## Cenários
| Suíte | Cenário | Resultado esperado |
|---|---|---|
| `platform` (U1) | Outbox com 2 despachantes concorrentes, ordem por agregado, eventos sem consumidor | Cada evento entregue uma vez, na ordem |
| `u2` | Migração 002, imutabilidade do histórico e dos aceites, criação de conta completa, limpeza de rascunhos e conciliação de identidade | Tabelas imutáveis recusam UPDATE, DELETE e TRUNCATE |
| `u3` | Migração 003 e índice de sessão ativa única | Segunda sessão ativa da mesma conta é recusada pelo banco |
| `u3` | Webhook assinado pelo HTTP, nos 3 resultados | Status, histórico e outbox coerentes |
| `u3` | Webhook e consulta periódica simultâneos | Uma só transição |
| `u3` | Nova tentativa concorrente, `SKIP LOCKED`, limite de leitura, consumidor do push e troca do token entre contas | Conforme as regras R-RTY, R-REC e R-PSH |
| `u4` | Migração 004, índices e CHECKs | Nível acima de 9 e falhas acima de 3 são recusados |
| `u4` | Login, tela inicial por status, renovação, reuso e logout pelo HTTP | Só o hash do refresh token no banco, família revogada no reuso |
| `u4` | Conta criada pelo cadastro (U2) | Já nasce com a família do refresh token |
| `u4` | 10 tentativas paralelas por 2 instâncias da API | Exatamente 3 chamadas ao provedor, 7 respostas `LOGIN_LOCKED` |
| `u4` | Provedor indisponível e CPF sem conta | Reserva devolvida, sem CPF no banco |
| `u4` | Limpeza do `AuthCleanupJob` | Remove só o que passou do prazo |
## Resultado esperado
4 suítes e 53 testes passando, em cerca de 10 s.
## Logs
Os testes usam um logger em memória. Para depurar, imprima `api.text()` ou `api.lines` no teste. O PostgreSQL local: `docker logs aws-ai-dlc-postgres-1`.
## Limpar
```bash
docker compose down            # mantém o volume
docker compose down -v         # apaga também os dados
```
As suítes truncam só as tabelas mutáveis que usam. Contas e histórico são imutáveis, e cada teste usa um CPF novo.
## Integração entre as unidades (cobertura)
| Fluxo | Unidades | Onde é testado |
|---|---|---|
| Cadastro até a conta criada, com tokens | U2 e U4 | `u4.integration` (família do refresh token) |
| Conta criada até o resultado do KYC | U2 e U3 | `u3.integration` e o Appium `kyc.e2e.ts` |
| Resultado do KYC até a tela certa depois do login | U3 e U4 | `auth.test.tsx` (app) e o Appium `auth.e2e.ts` |
| Status que sai de `EM_ANALISE` até o push | U3 | `u3.integration` (outbox e consumidor) |
