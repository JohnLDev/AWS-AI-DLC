# Instruções dos testes de ponta a ponta
## 1. Automação de interface com o Appium (NFR-TST-07)
Roda no app nativo de Release, pelo XCUITest (iOS) e pelo UiAutomator2 (Android), com a API local em modo mock (`ADAPTER_IDENTITY=mock`, `ADAPTER_KYC=mock`, `ADAPTER_PUSH=mock`) e o worker de pé. O SDK nativo da Didit e a câmera real **não** rodam aqui.
### Pré-requisitos
- `docker compose up -d` (PostgreSQL) e um simulador iOS ligado (`xcrun simctl boot "iPhone 15"`), ou um emulador Android (JDK 17).
- `cd e2e/native && npm ci --no-workspaces`.
### Executar
```bash
cd e2e/native
npm run e2e:ios                      # ou: npm run e2e:android
E2E_REBUILD=1 npm run e2e:ios        # força um novo build do app (obrigatório depois de mudar módulo nativo)
IOS_UDID=<udid> E2E_GREP="login|bloqueio" npm run e2e:ios   # só alguns cenários
```
O `scripts/run-e2e.sh` gera os peppers, sobe a API e o worker com limites altos e prazos curtos (`KYC_POLL_*`, `KYC_MOCK_REVIEW_DELAY_SECONDS`, `KYC_RETRY_WAIT_SECONDS`, `LOGIN_FAILURE_MIN_MS`), faz o build se faltar e roda o WebdriverIO. Em falha, a captura de tela, o `page source` e os logs da API, do worker e do Appium ficam em `e2e/native/artifacts/`.
### Cenários
| Arquivo | Cobertura | Duração aproximada |
|---|---|---|
| `specs/onboarding.e2e.ts` (U2) | Cadastro completo, CPF inválido, menor de idade, CPF já cadastrado, voltar sem perder dados, código errado e reenvio, retomada do rascunho, senha, aceites e acessibilidade | 10 a 15 min (o reenvio espera 60 s) |
| `specs/kyc.e2e.ts` (U3) | CPF 0 e 4 aprovam e chegam à home, 5 nega, 8 e 9 passam por análise, nova tentativa depois do prazo, retomada na tela de início | 8 a 12 min |
| `specs/auth.e2e.ts` (U4) | Login por status (aprovada, negada e aguardando), sessão que continua ao reabrir, mesma mensagem para CPF sem conta, bloqueio na quarta tentativa e logout | 6 a 10 min |
### Resultado esperado
Todos os cenários passam. Cada CPF e cada celular é novo por cenário, então a ordem não importa.
## 2. Fluxo completo em aparelho físico (E2E-01 a E2E-03)
Só um aparelho real roda o SDK da Didit com a câmera. Pré-requisitos:
- iPhone com Modo Desenvolvedor, pareado com o Mac, e conta de desenvolvedor (um Personal Team serve). Build em aparelho: ver `build-instructions.md`, seção 8.
- Aplicação de **sandbox** da Didit com workflow de KYC publicado (documento, prova de vida e comparação facial, sem NFC) e as variáveis `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET` e `DIDIT_WORKFLOW_ID` no `services/backend/.env`.
- API acessível pelo iPhone (rede local, ou o CloudFront da U1b) e o worker rodando, com `ADAPTER_KYC=real`.
- Webhook real: só com a URL pública (CloudFront). Sem ela, o resultado chega pela consulta periódica.
| ID | Cenário | Passos | Esperado |
|---|---|---|---|
| E2E-01 | Caminho aprovado | Cadastrar, abrir a validação, fotografar o documento e fazer a selfie no sandbox com o resultado aprovado | Tela inicial com "Bem-vinda, {nome}" |
| E2E-02 | Caminho negado | Usar o cenário de recusa do sandbox | Tela de negada, sem o motivo, e a data de nova tentativa |
| E2E-03 | Em análise e push | Usar o cenário de revisão manual e depois decidir na Console da Didit | Tela de em análise e, ao decidir, o push (com `projectId`, APNs e FCM configurados) |
Antes do primeiro cenário, confirme com `npm run kyc:smoke` (com autorização) que o contrato real bate com o adapter.
## 3. Verificações no ambiente na AWS (depois da U1b)
Ver `security-test-instructions.md` (Cognito, WAF, alarmes) e `performance-test-instructions.md`.
## Situação nesta rodada
O Appium do U2 passou no iOS (11 cenários) na construção da U2. Os cenários da U3 e da U4 foram escritos e passam no typecheck, mas **não foram executados**, a pedido do usuário. O Android segue pendente do JDK 17. O workflow `e2e-native` do GitHub falha em todos os pushes recentes (inclusive os de documentação) e a causa não foi investigada. Os cenários em aparelho físico e na AWS não foram executados.
