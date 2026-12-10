# Resumo do código: U3 KYC e notificação
Histórias: KYC-01 a KYC-08 e NOT-01 e NOT-02. Plano: `aidlc-docs/construction/plans/u3-kyc-code-generation-plan.md` (31 passos).

## Arquivos criados e alterados
### `packages/shared`
| Arquivo | Conteúdo |
|---|---|
| `src/account.ts` | `AccountStatus`, `NextStep` (7 valores), `AccountView` e `MAX_KYC_RETRIES` |

### `services/backend`
| Caminho | Conteúdo |
|---|---|
| `src/migrations/003_kyc.ts` | `kyc_sessions` (índice único parcial: uma sessão ativa por conta), `kyc_processed_events`, `push_tokens` |
| `src/platform/config/kyc.ts` e `schema.ts` | Variáveis `DIDIT_*`, `KYC_*`, `EXPO_ACCESS_TOKEN` e limites; regras de início (credenciais, URL https, prazo curto só em `local` e `workshop`) |
| `src/platform/http/{app,raw-body}.ts` | `rawBodyRoutes`: corpo bruto com limite próprio (1 MB) só na rota do webhook |
| `src/platform/observability/` | Redação de credenciais e assinaturas, `maskTail`, amostrador de logs, métricas do KYC |
| `src/platform/resilience/policies.ts` | Breaker e composição de políticas (`createBreaker`, `composePolicy`) |
| `src/modules/account/` | Máquina de estados, `nextStep`, soma de meses de calendário, `AccountService` (`GET /v1/accounts/me` e nova tentativa) |
| `src/modules/kyc/` | JSON canônico, verificador do webhook (V2, bytes brutos, `-Previous`, 300 s), `DiditKycProvider`, `MockKycProvider`, `KycDecisionService` (uma transação: conta, depois sessão), `KycService`, rotas, rotinas 2004 (consulta periódica), 2005 (revisão do mock) e 2006 (limpeza de eventos, 90 dias) |
| `src/modules/notification/` | `NotificationService` (token e consumidor de `AccountStatusChanged`), `ExpoPushSender`, `MockPushSender`, rotas |
| `src/composition/{kyc,api,worker}.ts`, `src/entrypoints/` | Montagem comum da API e do worker; consumidor registrado no worker |
| `scripts/kyc-smoke.ts` | `npm run kyc:smoke`: sessão e decisão no sandbox, só status no console (não roda sem autorização) |

### `apps/mobile`
| Caminho | Conteúdo |
|---|---|
| `src/features/kyc/` | Cliente da API, `routeForNextStep`, `useAccount` (polling de 5 s por 3 min), `KycProvider` (adapters e ciclo do push), `AccountGate`, `useStartVerification`, adapters reais (Didit SDK, câmera, push) e as telas `start`, `waiting`, `in-review`, `declined` e `home` |
| `app/kyc/*`, `app/home.tsx`, `app/index.tsx` | Rotas; a rota inicial autenticada navega pelo `nextStep` |
| `app.json`, `app.config.ts` | Plugins `expo-camera` e `expo-notifications`, SDK da Didit sem NFC, `projectId` do Expo por `EXPO_PUBLIC_EAS_PROJECT_ID` |

### Testes
- Backend: unitários e de contrato (vetores HMAC gerados fora do código, servidores `node:http` falsos), casos de uso em memória com HTTP, rotinas, propriedades (PBT-02, 03, 04, 05, 06 e `nextStep` total) e integração com PostgreSQL (webhook assinado nos 3 resultados, concorrência, `SKIP LOCKED`, outbox e push).
- App: telas, `nextStep`, fluxo de início com adapters falsos, polling e tempo limite, nova tentativa, push e adapters reais com módulos simulados.
- Appium: `e2e/native/specs/kyc.e2e.ts` com `ADAPTER_KYC=mock` (o `run-e2e.sh` agora sobe também o worker).

## Decisões de implementação
- JSON canônico por `Object.keys().sort()`, a mesma ordem da amostra da Didit. Segredo do webhook vazio recusa tudo (`INVALID_SIGNATURE`).
- O mock tem dois níveis: `FLAG_KYC_MOCK` troca só a decisão da Didit pelo CPF; `ADAPTER_KYC=mock` não usa rede, e a decisão aparece pela consulta periódica depois do aviso de conclusão do SDK.
- `AccountCreationNextStep` (`START_KYC` ou `SIGN_IN`) mantém o contrato da U2; `NextStep` com 7 valores é o da U3.
- Falha no aviso de conclusão do SDK: a nova tentativa na tela repete só o aviso, sem abrir outra sessão.
- Sem backend novo de dependências (fetch, `node:crypto`, cockatiel).

## Pendências
- Android: build e Appium (JDK 17) e a primeira execução do `e2e-native` Android da U2 seguem sem análise.
- `npm run kyc:smoke` não foi executado: o contrato real da Didit só será confirmado depois da autorização.
- Push real (EAS `projectId`, APNs e FCM) e o SDK nativo da Didit com câmera real: validação em aparelho físico.
- WAF (`SizeRestrictions_BODY`, 8 KB) precisa de exceção para o webhook na U1b.
