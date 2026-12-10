# Resumo do código: U2 Cadastro e credenciais

Histórias: CAD-01 a CAD-05 e CRED-01 a CRED-04. Plano: `aidlc-docs/construction/plans/u2-cadastro-code-generation-plan.md` (31 passos).

## Arquivos criados

### `packages/shared`

| Arquivo | Conteúdo |
|---|---|
| `src/text.ts`, `src/phone.ts`, `src/password.ts` | Normalização de texto e nome, celular BR em E.164, regras de senha (R-PWD-01 a 03) |
| `src/masks.ts` | Máscaras de CPF, data, celular, CEP e reais |
| `src/schemas/registration.ts` | Schemas zod usados pelo app e pelo backend |

### `services/backend/src`

| Caminho | Conteúdo |
|---|---|
| `migrations/002_registration.ts` | 9 tabelas da U2, gatilhos `forbid_mutation` (UPDATE, DELETE e TRUNCATE) e documentos de exemplo |
| `platform/clock.ts`, `platform/http/client-ip.ts` | Relógio injetável; IP do cliente pelo socket ou pelo `CloudFront-Viewer-Address`, com IPv6 em /64 e falha fechada |
| `platform/rate-limit/` | `RateLimiter` (`consume` e `consumeDistinct`), armazenamento PostgreSQL e em memória |
| `modules/registration/` | Rascunho, código do celular, serviço, rotas HTTP e rotinas de limpeza (2001 e 2002) |
| `modules/consent/` | Hash do registro de aceite (JSON canônico v1), serviço e persistência |
| `modules/account/` | Conta, histórico e unidade de trabalho da criação |
| `modules/auth/` | Política de senha, Pwned Passwords com circuit breaker, provedor de identidade mock e Cognito, autenticadores `jwt` e `draft`, conciliação de identidade (2003) |
| `services/account-creation-service.ts` | Criação da conta com intenção de identidade, compensação e repetição segura |
| `composition/api.ts`, `composition/worker.ts`, `composition/identity.ts` | Montagem dos módulos nas entradas da U1 |

### `apps/mobile`

| Caminho | Conteúdo |
|---|---|
| `app.config.ts` | Libera HTTP em texto claro só no build de teste do Android (`E2E_BUILD=1`) |
| `src/AppProviders.tsx`, `src/shared/api/ApiProvider.tsx`, `src/shared/config.ts` | Providers da raiz e endereço da API (`EXPO_PUBLIC_API_URL`) |
| `src/features/onboarding/` | Cliente da API, mensagens pt-br por `code`, `OnboardingProvider` (senha só em memória), componentes das etapas e as 7 telas |
| `app/onboarding/*.tsx`, `app/kyc/start.tsx`, `app/sign-in.tsx` | Rotas do cadastro e telas provisórias da U3 e da U4 |

### `e2e/native` (fora dos workspaces)

| Caminho | Conteúdo |
|---|---|
| `package.json` | Appium 4.1.0, xcuitest 13.9.1, uiautomator2 10.7.1, WebdriverIO 10.2.0 |
| `wdio.shared.conf.ts`, `wdio.ios.conf.ts`, `wdio.android.conf.ts` | Configurações; artefatos guardados só em falha; `E2E_GREP` para rodar só alguns cenários |
| `helpers/`, `specs/onboarding.e2e.ts` | Seletores por `testID`, esperas explícitas e 11 cenários ligados às histórias |
| `scripts/build-ios.sh`, `build-android.sh`, `run-e2e.sh` | Builds de Release e execução com a API local |

### Outros

- `.github/workflows/e2e-native.yml`: Android em todo PR, iOS em push na `main` e por acionamento manual, actions fixadas por SHA.
- `.env.example` e `README.md` atualizados.

## Testes

| Conjunto | Arquivos | Resultado |
|---|---|---|
| Backend, unitários e propriedades | `tests/unit/u2-*.test.ts`, `tests/property/u2.property.test.ts` | 124 testes; 95,3% de instruções e 87,3% de ramos |
| Backend, integração com PostgreSQL 18.7 | `tests/integration/u2.integration.test.ts` | 25 testes (com os da U1) |
| App | `__tests__/onboarding.test.tsx`, `__tests__/layout.test.tsx` | 40 testes; 95,2% de linhas |
| Appium no simulador iOS (iPhone 15, iOS 17.2, Xcode 27.2) | `e2e/native/specs/onboarding.e2e.ts` | 11 cenários passando |

Os testes do app usam as rotas reais pelo `renderRouter` do Expo Router e um backend simulado que reaproveita os schemas do `packages/shared`.

## Validação (Step 31)

| Verificação | Resultado |
|---|---|
| Instalação limpa (`npm ci`), prettier, lint e typecheck dos 3 workspaces e do `e2e/native` | OK |
| Testes de `packages/shared` | 90 testes; 98,9% das linhas |
| Testes do backend (unitários e propriedades) | 124 testes; 95,3% das instruções e 87,3% dos ramos |
| Testes do app | 40 testes; 95,2% das linhas |
| Integração do backend com PostgreSQL 18.7 | 25 testes passando |
| Imagem Docker (`linux/arm64`, distroless) | Build OK, 217 MB |
| Container da API e fluxo por `curl` | Rascunho, dados pessoais, endereço, código `000000`, aceites e `POST /v1/accounts` com `201`, `AGUARDANDO_VALIDACAO`, `START_KYC` e tokens. CPF repetido devolve `CPF_ALREADY_REGISTERED`. Rascunho concluído devolve `DRAFT_NOT_FOUND`. Nenhuma linha do log com CPF, senha ou token. |
| App iOS de Release no simulador | Build OK com assinatura ad hoc; captura de tela abaixo |
| Appium no simulador iOS (iPhone 15, iOS 17.2) | 11 cenários passando |
| Build Android de Release e Appium no emulador | **Não validado localmente** (falta o JDK 17). O workflow `e2e-native` roda o Android na CI. |
| Pipeline `pr` no GitHub (commit `0da0ef0`) | Passou (`quality` e `security`) |
| Workflow `e2e-native` no GitHub (commit `0da0ef0`) | Não acompanhado: o usuário pulou esta verificação. O primeiro run do Android (run 48579056534) não foi analisado. |

![Etapa de dados pessoais no simulador iOS](ios-personal-data.png)

## Problemas encontrados e decisões

1. **CPF recusado passava na segunda tentativa (corrigido no código).**
   - **Achado:** o teste de propriedades do limitador encontrou o caso. Um CPF novo recusado pelo limite de CPFs distintos por IP (R-RL-02) ficava marcado como visto, e a repetição do mesmo CPF passava. Na prática, cada CPF passaria na segunda tentativa e o limite não teria efeito.
   - **Correção:** `RateLimitStore.forget` remove a marca quando o item é recusado. Há testes de propriedades e de integração para o caso.
2. **Área segura no iOS.** A captura de tela mostrou o "Voltar" embaixo da barra de status. As telas das etapas agora usam `useSafeAreaInsets`.
3. **Limite de códigos por celular nos testes nativos.** O backend aceita 5 códigos por número por hora (R-PHN-05), e esse limite não é configurável. Os cenários do Appium usam um celular novo por teste.
4. **App antigo no simulador.** Com `noReset`, o Appium usaria um build anterior já instalado. O `run-e2e.sh` desinstala o app antes de rodar.
5. **Teclado numérico do iOS.** Ele não tem tecla para fechar. O helper toca num texto comum visível acima do teclado, sem depender de coordenadas.
6. **Vulnerabilidades do pacote de e2e.** Duas dependências antigas (`appium@3.9.1` e `ws@8.22.0`, alerta alto GHSA-37g9-w4hg-h9qr) vinham do `@wdio/cli`. O `overrides` fixa `appium` 4.1.0 e `ws` 8.23.2. Restam 19 alertas moderados, só em ferramenta de teste, que não vai para o app nem para a imagem.

## Pendências

- **Android:** o build de Release e o Appium no emulador não foram validados localmente, porque a máquina não tem o JDK 17. A pendência AND-01 continua aberta. O workflow `e2e-native` roda o Android na CI.
- **AWS (U1b):** Cognito real, roles `kyc_migrator` e `kyc_app`, segredos e alarmes. O inventário está em `aidlc-docs/construction/shared-infrastructure.md`.

## Conformidade das extensões

| Extensão | Situação |
|---|---|
| Security | Atendidas nesta unidade: SECURITY-03 (logs sem CPF, senha ou token), 05 (validação com zod nas duas pontas), 08 (rotas fechadas por padrão, autenticadores `jwt` e `draft`), 09 (erros sem detalhe interno), 10 (dependências fixadas), 11 (limites de taxa e enumeração), 12 (senha NIST com checagem de vazamento), 13 (prova do aceite com hash e imutabilidade), 14 (alarmes por métrica) e 15 (falha fechada sem peppers, sem SMS real e no IP do CloudFront). SECURITY-01, 02, 06 e 07 dependem da U1b. SECURITY-04 é N/A (sem HTML). |
| Resiliency | RESILIENCY-10 (timeout, retentativa e breaker no Pwned Passwords e no Cognito), compensação e conciliação de identidade, rotinas com trava e timeout. Itens de infraestrutura dependem da U1b. |
| PBT | PBT-02 e 03 (ida e volta, determinismo e sensibilidade do hash do aceite), 06 (ciclo do código do celular contra modelo e limitador), 07 (geradores de domínio), 08 (seed registrada) e 10 (regressões separadas): conformes. |

Nenhuma regra está bloqueando nesta unidade. As regras que dependem da AWS estão pendentes no item U1b, aceito pelo usuário.
