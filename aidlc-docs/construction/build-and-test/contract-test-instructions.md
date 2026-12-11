# Instruções dos testes de contrato
Os contratos externos são exercitados com servidores `node:http` e clientes de SDK falsos, que respondem como a documentação dos provedores. Eles rodam em `npm test` e não precisam de rede nem de credenciais.
| Contrato | Teste | Cobre |
|---|---|---|
| Didit: criar sessão e ler a decisão | `tests/unit/u3-adapters.test.ts` | Cabeçalho `x-api-key` só no cabeçalho, `workflow_id` e `vendor_data`, repetição só na leitura, `401`, `402`, `403`, `429` com `Retry-After`, timeout e breaker |
| Didit: assinatura do webhook | `tests/unit/u3-webhook-verifier.test.ts` | Vetores gerados fora do código (Python), `X-Signature-V2` e bruta, cabeçalhos `-Previous`, janela de 300 s |
| Expo Push | `tests/unit/u3-adapters.test.ts` | Ticket `ok`, `DeviceNotRegistered`, `429` e `5xx`, timeout e breaker |
| Cognito | `tests/unit/u2-auth.test.ts` e `u4-domain-adapters.test.ts` | `AdminInitiateAuth`, `GetTokensFromRefreshToken`, `RevokeToken`, `NotAuthorizedException`, `RefreshTokenReuseException` e erros temporários |
| API do backend para o app | `apps/mobile/test-utils/fakeOnboardingApi.ts` e os testes do app | O app usa o mesmo formato `problem+json` e os mesmos `code` que o backend |
## Confirmar contra os serviços reais (manual)
| Contrato | Como | Quem autoriza |
|---|---|---|
| Didit (sandbox) | `npm run kyc:smoke --workspace services/backend`: cria uma sessão, lê a decisão e imprime só o status. Lê as variáveis `DIDIT_*` do `services/backend/.env` | O usuário (pode gastar crédito do sandbox) |
| Webhook da Didit | Cadastrar a URL do CloudFront e usar o evento de teste da Didit. Esperado: `200` e `WebhookRejected` sem aumento | Depende da U1b |
| Cognito | Ver `security-test-instructions.md` (RT-20 e RT-21) | Depende da U1b |
Se o formato real diferir do que os testes assumem, só o adapter correspondente muda (`DiditKycProvider`, `ExpoPushSender` ou `CognitoIdentityProvider`).
## Situação nesta rodada
Os contratos com fakes passaram em `npm test`. O `kyc:smoke` **não foi executado** (precisa da autorização do usuário). O webhook e o Cognito reais dependem da U1b.
