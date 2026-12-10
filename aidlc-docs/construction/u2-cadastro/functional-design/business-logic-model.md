# Modelo de lógica e contratos da API: U2 Cadastro e credenciais

## Fluxos

### F-U2-1. Salvar dados pessoais
```
1. Resolver o rascunho pelo X-Registration-Token (R-DRF-02).
2. Validar o schema e normalizar nome, e-mail e CPF.
3. Verificar a idade (R-PER-03). Se for menor: 422 UNDERAGE.
4. Se o CPF é diferente do já salvo, contar no limite R-RL-02.
5. account.existsByCpf(cpf). Se existir: 409 CPF_ALREADY_REGISTERED.
6. Gravar no rascunho, renovar expires_at e devolver o DraftView.
```

### F-U2-2. Pedir e confirmar o código do celular
```
Pedir:
1. Normalizar o celular (R-PHN-01). Se mudou, limpar phone_verified_at.
2. Checar o intervalo de 60 s e os limites por celular e por rascunho (R-PHN-05).
3. Invalidar os códigos anteriores do rascunho.
4. Gerar o código: "000000" se simulado, senão 6 dígitos aleatórios.
   Gravar o HMAC, com validade de 10 minutos.
5. Enviar pelo PhoneCodeSender (nada é enviado no modo simulado).
6. Responder 202 com resendAvailableAt e expiresAt.

Confirmar (em transação, com a linha do código travada):
1. Buscar o código ativo do rascunho. Se não houver: 422 NO_ACTIVE_CODE.
2. Vencido: 410 CODE_EXPIRED.
3. Comparar o HMAC em tempo constante.
   - Errado: somar 1 em attempts. Se chegar a 5, invalidar e responder 422 TOO_MANY_ATTEMPTS.
     Senão, 422 WRONG_CODE com attemptsLeft.
   - Certo: marcar consumed_at, gravar phone_verified_at no rascunho e devolver o DraftView.
```

### F-U2-3. Aceitar documentos
```
1. Para cada aceite recebido, conferir se a versão é a vigente (R-CON-03).
2. Gravar no rascunho { documentType, documentVersion, acceptedAt: horário do servidor },
   substituindo um aceite anterior do mesmo tipo.
```

### F-U2-4. Criar a conta (serviço S1)
```
Entrada: token do rascunho e senha.
0. Limite R-RL-03.
1. Resolver o rascunho.
   - Se já concluído: repetição segura (R-ACC-06). Autenticar com a senha e devolver a conta.
2. Verificar se está completo (R-ACC-01), incluindo os aceites vigentes (R-CON-04).
   Revalidar a idade.
3. Validar a senha (R-PWD-01 a 04). A checagem da Pwned Passwords tem timeout de 2 s e,
   se falhar, o cadastro segue.
4. account.existsByCpf. Se existir: 409 CPF_ALREADY_REGISTERED.
5. accountId = novo UUID.
   auth.createIdentity(username = accountId, password), com política do Cognito.
6. Transação:
   a. INSERT accounts (status AGUARDANDO_VALIDACAO). CPF duplicado lança erro de unicidade.
   b. INSERT account_status_history (from NULL, to AGUARDANDO_VALIDACAO, origin 'cadastro').
   c. consent.recordAcceptances: para cada aceite, ler content_hash da versão e montar o
      registro, calculando record_hash (R-CON-05), e inserir.
   d. Marcar o rascunho como concluído (completed_at, account_id) e apagar os dados pessoais
      e os aceites do rascunho (R-ACC-07).
7. Se o passo 6 falhar: auth.deleteIdentity(accountId).
   - Se a falha foi de unicidade: 409 CPF_ALREADY_REGISTERED.
   - Senão: 500 genérico.
   - Se a compensação falhar: log IDENTITY_ORPHANED e métrica para alarme.
8. Autenticar no Cognito (AdminInitiateAuth).
   - Deu certo: 201 com os tokens.
   - Falhou: 201 com nextStep SIGN_IN (R-ACC-05).
```

### F-U2-5. Middleware JWT
```
1. Ler Authorization: Bearer <token>. Se faltar: 401.
2. Verificar a assinatura com a chave do JWKS (em cache, recarregada quando aparece um kid
   desconhecido) ou com a chave do mock.
3. Conferir exp, iss, client_id e token_use = 'access'. Se algo falhar: 401.
4. res.locals.accountId = sub.
```

---

## Contratos da API `/v1` da U2

Todas as respostas de erro usam o formato RFC 9457 da U1. Os nomes JSON são em camelCase.

| Método e rota | Autenticação | Entrada | Sucesso | Erros |
|---|---|---|---|---|
| `POST /v1/registration-drafts` | Pública (R-RL-01) | vazio | `201 { draftToken, expiresAt, step }` | 429 |
| `GET /v1/registration-drafts/current` | Rascunho | — | `200 DraftView` | 404 |
| `PUT /v1/registration-drafts/current/personal-data` | Rascunho | `{ fullName, cpf, birthDate (AAAA-MM-DD), email, monthlyIncomeCents }` | `200 DraftView` | 400, 404, 409 `CPF_ALREADY_REGISTERED`, 422 `UNDERAGE`, 429 |
| `PUT /v1/registration-drafts/current/address` | Rascunho | `{ cep, street, number, complement?, district, city, uf }` | `200 DraftView` | 400, 404 |
| `POST /v1/registration-drafts/current/phone-codes` | Rascunho | `{ phone }` | `202 { expiresAt, resendAvailableAt }` | 400, 404, 429 |
| `POST /v1/registration-drafts/current/phone-verifications` | Rascunho | `{ code }` (6 dígitos) | `200 DraftView` | 400, 404, 410, 422 `WRONG_CODE`, `TOO_MANY_ATTEMPTS`, `NO_ACTIVE_CODE` |
| `PUT /v1/registration-drafts/current/consents` | Rascunho | `{ acceptances: [{ documentType, documentVersion }] }` (1 ou 2) | `200 DraftView` | 400, 404, 422 `DOCUMENT_VERSION_NOT_CURRENT` |
| `DELETE /v1/registration-drafts/current` | Rascunho | — | `204` | 404 |
| `GET /v1/consent-documents/current` | Pública | — | `200 [{ documentType, version, title, content, contentHash }]` | — |
| `POST /v1/password-checks` | Rascunho (R-RL-04) | `{ password }` | `200 { ok: true }` | 400, 404, 422 `WEAK_PASSWORD`, `BREACHED_PASSWORD`, 429 |
| `POST /v1/accounts` | Rascunho (R-RL-03) | `{ password }` | `201 { accountId, status, nextStep, tokens? }` | 400, 401 `INVALID_CREDENTIALS`, 404, 409 `DRAFT_INCOMPLETE`, `CPF_ALREADY_REGISTERED`, 422 `UNDERAGE`, `WEAK_PASSWORD`, `BREACHED_PASSWORD`, 429, 503 |

**Autenticadores registrados pela U2:**
- `draft`, que lê o `X-Registration-Token`
- `jwt`, usado pela U3 e pela U4

## Interfaces entregues às outras unidades

```ts
// account (U2), usado pela U3 e pela U4
existsByCpf(cpf: Cpf): Promise<boolean>;
findIdByCpf(cpf: Cpf): Promise<AccountId | null>;
createAccount(trx, input: { accountId; draft: CompletedDraft }): Promise<void>;

// auth (U2), usado pela U3 e pela U4
authenticators.jwt                        // middleware F-U2-5
issueTokensWithPassword(accountId, password): Promise<SessionTokens | null>;   // AdminInitiateAuth
createIdentity(accountId, password): Promise<void>;
deleteIdentity(accountId): Promise<void>;

// Port IdentityProvider, com adapters Cognito (U1b) e Mock (local)
interface IdentityProvider {
  createUser(username: string, password: string): Promise<void>;
  deleteUser(username: string): Promise<void>;
  authenticate(username: string, password: string): Promise<SessionTokens | null>;
  verifyAccessToken(token: string): Promise<AccessClaims>;   // lança erro se inválido
}
```

A U4 acrescenta `refresh` e `revoke` ao `IdentityProvider`, sem mudar as assinaturas acima.
