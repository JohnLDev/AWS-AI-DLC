# Instruções dos testes de segurança
## Automáticos (rodam no pipeline `pr`)
| Verificação | Comando | Resultado desta rodada |
|---|---|---|
| Dependências de produção | `npm audit --omit=dev --audit-level=high` | Saída `0`: nenhuma vulnerabilidade alta ou crítica. Restam 20 de severidade moderada, todas em dependências de ferramentas do Expo e do Jest (por exemplo, `minimatch`) |
| Dependências e repositório | Trivy (no pipeline `pr`, job `security`) | Passou no último push |
| Imagem do backend | Trivy sobre a imagem (job `security`) | Passou no último push |
| SBOM | CycloneDX, artefato `sbom-backend` | Gerado no pipeline |
| Rotas fechadas por padrão | `tests/unit/http.test.ts` e os testes de rotas | Rota sem declaração de acesso impede a inicialização |
## Testes de abuso já automatizados
| Risco | Teste |
|---|---|
| IDOR em sessão, token de push, nova tentativa e logout | `u3-kyc-flow`, `u3-account-notification` e `u4-access-flow` |
| Forja e repetição do webhook (assinatura, carimbo antigo, corpo alterado, evento repetido) | `u3-webhook-verifier` e `u3-kyc-flow` |
| Enumeração de CPF no login (mesma resposta, mesmo número de chamadas e piso de tempo) | `u4-access-flow` e a propriedade PBT-02 |
| Bloqueio proposital, concorrência do bloqueio (10 tentativas, 2 instâncias) | `u4-access-flow`, propriedades e `u4.integration` |
| Reuso de refresh token e logout de token de outra conta | `u4-access-flow` e `u4.integration` |
| Dados sensíveis em log (CPF, senha, tokens, assinatura, segredo) | `logger.test.ts` e os testes de fluxo, que conferem o texto do log |
| Corpo grande fora do webhook (413) | `u3-rawbody` e `u3-kyc-flow` |
## Manuais, no ambiente na AWS (dependem da U1b)
1. **Reuso de refresh token no Cognito real (RT-20).**
   1. Entre com uma conta, renove e guarde o primeiro refresh token (A) e o segundo (B).
   2. Espere mais de 12 s e use A: esperado `401 INVALID_REFRESH_TOKEN` e alarme `RefreshReuseDetected`.
   3. Tente renovar com B, **direto na API do Cognito** (`GetTokensFromRefreshToken` com o ClientId): esperado que o Cognito também recuse. Se B ainda renovar, a revogação do `RevokeToken` não alcança a sessão de tokens inteira, e o desenho precisa guardar o token vivo (decisão a revisar).
2. **Fluxo `REFRESH_TOKEN_AUTH` desligado:** conferir que `GetTokensFromRefreshToken` funciona com `ALLOW_REFRESH_TOKEN_AUTH` fora do app client. Se não funcionar, ligar o flag (o código nunca chama esse fluxo).
3. **Tempo igual para CPF com e sem conta (RT-21).** 200 logins com senha errada para um CPF com conta e 200 para um CPF sem conta, com o piso de 600 ms. Esperado: mesma resposta e diferença de mediana abaixo de 50 ms. Se passar, subir `LOGIN_FAILURE_MIN_MS`.
4. **Webhook real com o WAF:** enviar o evento de teste da Didit com o objeto `decision` (acima de 8 KB). Esperado `200`. Se vier `403` do WAF, ajustar a regra `SizeRestrictions_BODY` para o caminho (item da U1b).
5. **Cabeçalhos e TLS:** conferir que a API só aceita HTTPS pelo CloudFront, que o ALB só aceita o CloudFront e que a resposta não expõe `x-powered-by`.
6. **Segredos:** conferir que `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET` e `EXPO_ACCESS_TOKEN` não aparecem em log, no Terraform, na imagem nem no app. Varredura de segredos (Gitleaks) no pipeline continua adiada para a U1b.
7. **Alarmes:** disparar de propósito `LoginFailed`, `LoginLocked`, `RefreshReuseDetected` e `WebhookRejected` e conferir o e-mail do SNS.
## Registrar achados
Cada achado vai para `build-and-test-summary.md` com severidade, evidência e correção. Falha de segurança alta ou crítica bloqueia a passagem para Operations.
