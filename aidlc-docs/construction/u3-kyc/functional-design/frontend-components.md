# Componentes do app: U3 KYC e notificação

Regras citadas como `R-xxx` estão em `business-rules.md`. O app segue o padrão da U2: `testID` no formato `{tela}-{elemento}-{papel}`, rótulo de acessibilidade em todo botão e campo, erros por `code`, `accessibilityRole="alert"` nas mensagens e área segura (`useSafeAreaInsets`).

## Navegação

```
app/index.tsx
├── sem sessão, sem rascunho ─> boas-vindas (U2)
├── com rascunho ─────────────> onboarding/resume (U2)
└── autenticado ──────────────> GET /v1/accounts/me e navega pelo nextStep
app/kyc/
├── _layout.tsx    Pilha do KYC e a consulta da conta (useAccount)
├── start.tsx      START_KYC: explica o fluxo, pede notificações e câmera, abre o SDK
├── waiting.tsx    WAIT_RESULT: espera o resultado (R-APP-03) ou, se atrasou, validar de novo
├── in-review.tsx  IN_REVIEW: "Seu cadastro está em análise"
└── declined.tsx   DECLINED_RETRY_LATER, DECLINED_CAN_RETRY e DECLINED_FINAL
app/home.tsx       HOME: boas-vindas provisória (a U4 completa o acesso)
```

**Mapa do `nextStep` para a rota** (`routeForNextStep`, uma função pura e testável):

| `nextStep` | Rota |
|---|---|
| `START_KYC` | `/kyc/start` |
| `WAIT_RESULT` | `/kyc/waiting` |
| `IN_REVIEW` | `/kyc/in-review` |
| `HOME` | `/home` |
| `DECLINED_RETRY_LATER`, `DECLINED_CAN_RETRY`, `DECLINED_FINAL` | `/kyc/declined` |

Ao criar a conta, a U2 já leva a `/kyc/start` (a rota provisória é substituída pela tela real). Uma tela fora do `nextStep` (por exemplo, abrir `/home` com a conta `NEGADA`) redireciona para a rota certa a partir da consulta da conta.

## Estado

### `useAccount` (TanStack Query)
- Chave `['account','me']`, função `GET /v1/accounts/me`, com `staleTime` curto.
- Na tela de espera, `refetchInterval` de 5 s por até 3 minutos (R-APP-03), com o intervalo desligado depois.
- Refaz a consulta quando o app volta ao primeiro plano (`AppState`) e quando a pessoa toca no push.
- Falha de rede: mostra a mensagem de rede e o botão "Tentar de novo". Não deixa a tela em branco.
- `401` sem renovação: o cliente da U1 já limpa a sessão e leva ao login.

### `didit-adapter` (M7)
Encapsula o `@didit-protocol/sdk-react-native` para que as telas e os testes não dependam do módulo nativo.

```ts
type SdkOutcome =
  | { kind: 'COMPLETED' }       // o SDK terminou. O status que ele devolve é só para mostrar progresso.
  | { kind: 'CANCELLED' }
  | { kind: 'CAMERA_DENIED' }
  | { kind: 'ERROR' };
startVerification(sessionToken: string): Promise<SdkOutcome>;
```

- A assinatura exata do SDK é conferida no Code Generation, pelos tipos do pacote.
- Em testes, há um adapter falso que devolve o resultado escolhido.
- O NFC fica desligado (R-APP-01).

### `push` (M8)
Usa `expo-notifications` e `expo-device`.

- `ensurePushRegistration()`: pede a permissão (se ainda não foi decidida), obtém o token do Expo e chama `PUT /v1/push-tokens/current`. Qualquer falha é silenciosa para a pessoa (R-APP-06): simulador, falta do `projectId` do Expo, permissão negada ou erro de rede.
- **Quando roda:** na tela de início (antes do SDK), em toda abertura autenticada com a permissão concedida, e no evento de troca de token do sistema (R-PSH-03).
- **Toque no push:** o `addNotificationResponseReceivedListener` refaz a consulta da conta e navega pelo `nextStep`. O push não leva o resultado.
- **Primeiro plano:** com o app aberto, o push não mostra alerta. A tela de espera já atualiza sozinha.

## Telas

| Tela | Elementos e ações | Endpoint | Tratamentos |
|---|---|---|---|
| `kyc/start` | Título "Validar sua identidade". Texto: documento com foto e selfie. Aviso de que o app pedirá a câmera e as notificações. Botão "Validar identidade". | `POST /v1/kyc/sessions`, `POST .../sdk-completions` e `PUT /v1/push-tokens/current` | Ver o fluxo abaixo. |
| `kyc/waiting` | Indicador "Aguardando o resultado". Texto de que pode levar alguns minutos. Depois de 3 minutos: "Avisaremos você" (com push) ou "Volte mais tarde" (sem push). Com `resultDelayed`: "A validação está demorando" e o botão "Validar de novo". | `GET /v1/accounts/me` e `POST /v1/kyc/sessions` | Rede e erro do servidor. |
| `kyc/in-review` | "Seu cadastro está em análise". Texto de que avisaremos quando houver resultado. | `GET /v1/accounts/me` | Atualiza ao voltar ao primeiro plano. |
| `kyc/declined` | `DECLINED_RETRY_LATER`: "Não foi possível aprovar sua conta" e "Você poderá tentar de novo a partir de {data}". `DECLINED_CAN_RETRY`: o botão "Tentar de novo". `DECLINED_FINAL`: "A negação é definitiva. Procure o atendimento." Sem motivo da recusa (R-DAT-02). | `POST /v1/accounts/me/kyc-retries` | `RETRY_TOO_EARLY` (relógio do aparelho adiantado): mostra a data do servidor. `RETRY_LIMIT_REACHED`: vai para o texto final. |
| `home` | "Bem-vinda" e "Sua conta foi aprovada". Provisória. | `GET /v1/accounts/me` | |

### Fluxo da tela `kyc/start`

1. O botão chama `ensurePushRegistration()` e espera o pedido do sistema terminar (concedido ou negado, R-PSH-03). A pessoa nunca é impedida de seguir.
2. Pede a permissão de câmera (`expo-camera`). Negada: mostra a explicação "A câmera é usada para fotografar o documento e fazer a selfie" e o botão "Abrir configurações" (`Linking.openSettings`), e não chama o backend (R-APP-04).
3. Chama `POST /v1/kyc/sessions`. `503` mostra "Não foi possível iniciar agora. Tente novamente mais tarde." e a conta continua como estava. `409 KYC_NOT_ALLOWED` refaz a consulta da conta e navega pelo `nextStep`.
4. Se `provider` for `mock`, pula o SDK. Senão, chama `startVerification(sessionToken)`.
5. `COMPLETED`: chama `POST .../sdk-completions` e navega para a tela de espera. `CANCELLED`: volta à tela de início, pronta para iniciar de novo. `ERROR`: mostra "Não foi possível abrir a validação. Tente de novo." (R-APP-05).
6. O botão fica desabilitado enquanto há requisição em andamento, para evitar envio duplicado.

## Acessibilidade e automação

- Todo botão tem `accessibilityLabel`. As mensagens usam `accessibilityRole="alert"` e `accessibilityLiveRegion="polite"`.
- Textos de status e de tentativa usam datas no formato `DD/MM/AAAA` do pt-BR.
- `testID` principais: `kyc-start-screen`, `kyc-start-button`, `kyc-start-camera-denied-text`, `kyc-start-settings-button`, `kyc-start-error`, `kyc-waiting-screen`, `kyc-waiting-delayed-text`, `kyc-waiting-restart-button`, `kyc-in-review-screen`, `kyc-declined-screen`, `kyc-declined-retry-date-text`, `kyc-declined-retry-button`, `kyc-declined-final-text` e `home-screen`.
- O Appium (iOS) cobre o caminho com `ADAPTER_KYC=mock`: do cadastro à tela `home` (CPF 0 a 4), à tela de negada (5 a 7) e à análise (8 e 9). O SDK nativo e a câmera real só rodam em aparelho físico (E2E-01 a E2E-03).

## Dependências novas do app

| Pacote | Uso |
|---|---|
| `expo-notifications` e `expo-device` | Permissão, token do Expo e toque no push |
| `expo-camera` | Só a consulta e o pedido da permissão de câmera (R-APP-04) |

Eles são módulos nativos. O app precisa de novo build do dev client, e o `app.json` ganha os plugins.

## Pré-requisitos externos do push (pendências fora do código)

- **Projeto do Expo (EAS):** `getExpoPushTokenAsync` precisa do `projectId` de um projeto do Expo, que entra em `extra.eas.projectId` do `app.json`. Sem ele, o app segue sem push (R-APP-06).
- **iOS:** push remoto em aparelho exige conta Apple Developer e a chave APNs configurada no projeto do Expo. O simulador não recebe push remoto do Expo.
- **Android:** exige as credenciais do Firebase (FCM v1) no projeto do Expo.
- Sem esses itens, a U3 funciona inteira com o mock de push, e o push real é validado no Build and Test.
