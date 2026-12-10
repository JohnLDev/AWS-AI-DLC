# Decisões de stack: U3 KYC e notificação

A U3 usa toda a stack da U1 e da U2. Na tabela abaixo estão só os itens novos. As versões do app são as do Expo SDK 58 (`bundledNativeModules`, conferido em 2026-12-10) e ficam fixadas no `package-lock.json` na Code Generation, instaladas com `npx expo install`.

| Item | Escolha | Versão | Onde | Motivo | Pergunta |
|---|---|---|---|---|---|
| Cliente da Didit | `fetch` nativo do Node 26 com `cockatiel` (já no monorepo) | nativo | backend | Duas chamadas (`POST /v3/session/` e `GET /v3/session/{id}/decision/`) com timeout, repetição e breaker, como a Pwned Passwords e o Cognito da U2 | 3 e 7 |
| Cliente do Expo Push | `fetch` nativo para `POST https://exp.host/--/api/v2/push/send` | nativo | backend | Uma chamada por envio. Evita o `expo-server-sdk` e uma dependência a mais | 7 |
| Verificação do webhook | `node:crypto` (`createHmac` e `timingSafeEqual`) com função própria de JSON canônico (chaves em ordem, Unicode preservado) | nativo | backend | O algoritmo é curto e fica sob testes de propriedades e vetores gerados pelo método documentado. Aceita também `X-Signature` sobre os bytes brutos, que dispensa a canonicalização. | 7 e 9 |
| Soma de meses | Função própria em `packages/shared` ou no módulo `account`, sobre `Date` em UTC | nativo | backend | Regra única de calendário (R-RTY-02) com testes de propriedades, sem `date-fns` | 7 |
| Servidores falsos nos testes | `node:http` | nativo | backend (testes) | Servem a Didit e o Expo falsos. Sem `nock` nem `msw`. | 7 e 9 |
| Script de fumaça | `services/backend/scripts/kyc-smoke.ts`, rodado com `npm run kyc:smoke` | — | backend | Confere o contrato real no sandbox com as credenciais do `.env`. Manual, fora do CI. | 9 |
| Push no app | **expo-notifications** | ~58.1.11 | app | Permissão, token do Expo e toque na notificação. Módulo nativo: exige novo build do dev client e o plugin no `app.json`. | 8 |
| Aparelho no app | **expo-device** | ~58.0.5 | app | Distingue simulador de aparelho, porque o simulador não obtém token do Expo (R-APP-06) | 8 |
| Permissão de câmera | **expo-camera** | ~58.0.14 | app | Só a consulta e o pedido da permissão antes do SDK, para mostrar a explicação e o atalho para as configurações (KYC-02). Usa a chave `NSCameraUsageDescription` que já existe. | 8 |
| SDK de verificação | `@didit-protocol/sdk-react-native` | 4.16.2 (U1) | app | Já instalado. NFC desligado no plugin e no workflow. | Plano, 10 |
| Consulta e estado do app | TanStack Query (U1) | 5.108.7 | app | Consulta da conta com `refetchInterval` na espera e refeita no primeiro plano | Plano, 15 |

## Variáveis de ambiente novas

As do Functional Design (`domain-entities.md`, seção de configuração), com o validador zod do `loadConfig` da U1. Entram no `.env.example` só os nomes, vazios para as credenciais.

## Consequências

- **Sem dependência nova no backend:** nada muda no `package.json` do backend, e a superfície de cadeia de suprimentos não cresce (SECURITY-10).
- **Peças próprias:** o JSON canônico e a soma de meses são código nosso. Os testes de propriedades e os vetores de assinatura fecham o risco de erro sutil, e a conferência por bytes brutos serve de apoio na assinatura.
- **Build do app:** os três módulos nativos exigem novo `expo prebuild` e novo build do dev client. O Appium (U2) passa a usar o build com eles, e o `build-ios.sh` e o `build-android.sh` não mudam.
- **Push real:** depende de um projeto do Expo (`projectId`), da chave APNs no iOS e do Firebase (FCM) no Android. Sem eles, o app segue sem push (R-APP-06), e o push real é validado no Build and Test.
- **Contrato da Didit:** os campos exatos de criação de sessão e de leitura da decisão são conferidos com o script de fumaça na Code Generation. Se o formato real diferir, só o adapter `DiditKycProvider` muda.
