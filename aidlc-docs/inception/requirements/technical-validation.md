# Validação técnica das pendências

**Data:** 2026-12-09
**Pedido:** "Faça os testes e as confirmações" (pendências listadas em `requirements.md`)

## Resumo

| Pendência | Resultado | Situação |
|---|---|---|
| SDK da Didit com Expo | O config plugin funciona com Expo SDK 58. O app iOS compilou (Debug e Release) com Xcode 27.2, abriu no simulador e o módulo nativo da Didit carregou. | iOS confirmado. Falta o build Android (JDK 17) e o teste no sandbox, com credenciais e aparelho |
| Expo SDK com Node 26 | O Expo SDK 58 exige Node 22.13 ou superior. O projeto instalou e passou no `expo-doctor` com Node 26.15.0. | Confirmado |
| Residência de dados (LGPD) | Levantamento feito para o jurídico. A decisão não é técnica. | Aguardando jurídico e compliance |

---

## 1. SDK da Didit com Expo

### Documentação

Fonte: [documentação do React Native SDK da Didit](https://docs.didit.me/integration/native-sdks/react-native-sdk).

**Requisitos e instalação**
- **Versões:** o pacote é `@didit-protocol/sdk-react-native`, versão 4.16.2. Exige React Native 0.76 ou superior com New Architecture, iOS 13 ou superior (15 com NFC) e Android API 24 ou superior, com Java 17.
- **Expo:** a instalação é por `npx expo install` mais o config plugin no `app.json`. O SDK não funciona no Expo Go e exige development build.
- **Permissões iOS:** o plugin não edita o `Info.plist`. As chaves de permissão, como `NSCameraUsageDescription`, precisam ser adicionadas em `expo.ios.infoPlist`.

**Fluxo de integração**
- **Sessão:** o backend cria a sessão em `POST https://verification.didit.me/v3/session/` com a API key e envia só o `session_token` ao app. A API key nunca vai para o aparelho.
- **Resultado no app:** o SDK devolve só o status (`Approved`, `Pending` ou `Declined`). Os dados completos da decisão chegam por webhook ao backend.
- **Assinatura do webhook:** HMAC-SHA256 no cabeçalho `X-Signature-V2`, calculado sobre o JSON canônico. Webhooks com `X-Timestamp` a mais de 300 segundos do relógio do servidor são rejeitados, e a comparação é feita em tempo constante ([guia da Didit](https://didit.me/pt-BR/blog/webhook-security-hmac-signature-validation-ptbr/)).
- **Limite de criação de sessão:** 600 requisições por minuto por API key.

### Teste executado (spike local, fora do workspace)

Local: `/tmp/kyc-spike/didit-spike`

| Passo | Resultado |
|---|---|
| Instalar Node 26.15.0 (LTS) via nvm | OK. O Node padrão da máquina continua 22.16.0. |
| `create-expo-app` com template TypeScript | Expo 58.1.2, React Native 0.88.2, TypeScript 6.0.3 |
| `npx expo install @didit-protocol/sdk-react-native expo-dev-client` | OK, versão 4.16.2, plugin adicionado ao `app.json` |
| `npx expo prebuild --clean --no-install` | OK. O Podfile recebeu o pod `DiditSDK` com versão fixa 4.16.2. O Android recebeu o repositório Maven da Didit e as regras do BouncyCastle. |
| `npx expo-doctor` | 20 de 20 checks passaram |
| `tsc --noEmit` com uma função que chama `startVerification(sessionToken)` | OK, sem erros com TypeScript 6.0.3 |

### Build iOS (após a atualização do Xcode)

| Passo | Resultado |
|---|---|
| Xcode | 27.2 (build 27B52). A licença foi aceita pelo usuário. |
| `pod install` | OK. 107 pods, incluindo `DiditSDK` 4.16.2 |
| `xcodebuild` Debug, simulador | `BUILD SUCCEEDED`. `DiditSDK.framework` embutido no app. |
| `xcodebuild` Release, simulador | `BUILD SUCCEEDED`, com o bundle JS embutido |
| Execução no simulador (iPhone 15, iOS 17.2) | O app abriu sem crash. A tela mostrou "Didit native module: OK (startVerification is function)". Isso prova que o TurboModule `SdkReactNative` foi registrado, porque `TurboModuleRegistry.getEnforcing` falharia na importação se não fosse. |
| Target mínimo do app | iOS 16.4 (Expo SDK 58) |

Evidências: `/tmp/kyc-spike/ios-build.log`, `/tmp/kyc-spike/ios-release.log` e `/tmp/kyc-spike/ios-release-check2.png`.

### O que não foi possível testar aqui

- **Build Android:** a máquina tem JDK 11, e o Android precisa de JDK 17. A solução é instalar o JDK 17 ou usar o EAS Build.
- **Abertura do fluxo da Didit:** `startVerification` não foi chamada, porque precisa de um `session_token` criado com a API key.
- **Fluxo real no sandbox:** precisa de uma conta Didit com API key, um workflow configurado e um aparelho físico com câmera para a prova de vida.

### Pontos de atenção encontrados

- **Repositório Maven Android:** o plugin aponta para o branch `main` do repositório Maven da Didit no GitHub. A versão do artefato é fixada pelo pacote, mas a origem é um branch, não uma tag. Isso deve ser registrado na análise de cadeia de suprimentos (SECURITY-10).
- **NFC:** vem ligado por padrão e eleva o mínimo do iOS para 15. RG e CNH brasileiros normalmente não têm chip NFC, só o passaporte. Desligar o NFC simplifica entitlements e provisioning. Fica como decisão para o design.

---

## 2. Expo SDK com Node 26

Fonte: [tabela de versões do Expo](https://docs.expo.dev/versions/latest/).

| Expo SDK | React Native | Node mínimo |
|---|---|---|
| 58 | 0.88 | 22.13 |
| 57 | 0.86 | 22.13 |
| 56 | 0.85 | 20.19 |

- O Expo documenta só a versão mínima do Node. O Node 26 atende a esse mínimo, e o spike instalou, rodou o prebuild e o `expo-doctor` sem erro com Node 26.15.0.
- O EAS Build usa a versão de Node da sua imagem. Ela pode ser fixada em 26 no `eas.json`.

---

## 3. Residência de dados e LGPD (para o jurídico)

Este é um levantamento de fontes oficiais para apoiar a decisão. Não é parecer jurídico.

- A LGPD permite transferir dados pessoais para fora do Brasil em hipóteses do art. 33, entre elas cláusulas-padrão contratuais aprovadas pela ANPD.
- A [Resolução CD/ANPD nº 19/2024](https://www.gov.br/anpd/pt-br/acesso-a-informacao/institucional/atos-normativos/regulamentacoes_anpd/resolucao-cd-anpd-no-19-de-23-de-agosto-de-2024) regulamenta a transferência internacional e define o texto das cláusulas-padrão. Segundo análises publicadas, o prazo de adaptação terminou em agosto de 2025 ([Tauil & Chequer](https://www.tauilchequer.com.br/pt/insights/publications/2025/08/end-of-grace-period-implementation-of-brazils-standard-contractual-clauses-in-international-transfers-of-personal-data)).
- Há três fluxos internacionais neste projeto, não só a região AWS:
  1. **AWS `us-east-1`:** cadastro, aceites e histórico de status.
  2. **Didit:** imagens de documento e selfie, que são dados biométricos e, portanto, sensíveis pelo art. 11 da LGPD.
  3. **Expo Push:** token do aparelho e texto da notificação passam pelos servidores do Expo.

**Perguntas para o jurídico:**
1. Que mecanismo do art. 33 cobre cada um dos três fluxos (por exemplo, cláusulas-padrão com a AWS, a Didit e o Expo)?
2. É preciso usar a região `sa-east-1` em produção, ou a transferência para `us-east-1` é aceitável com o mecanismo adequado?
3. Onde a Didit processa e guarda os dados biométricos, e por quanto tempo?

**Medida técnica já possível:** o texto do push não leva dados pessoais. Ele diz só que há uma atualização no cadastro, e o app busca o status no backend.
