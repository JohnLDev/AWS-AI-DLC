# Componentes do app: U1 Plataforma

A U1 entrega o shell do app e os serviços que as telas das fatias U2 a U4 usam. As telas de negócio são definidas no Functional Design de cada fatia.

## Hierarquia

```
app/_layout.tsx                 RootLayout
├── QueryProvider               TanStack Query (cache, retentativa padrão desligada para mutações)
├── SessionProvider             estado da sessão: carregando | sem sessão | com sessão
├── ErrorBoundary               tela genérica de erro inesperado
└── Stack (Expo Router)
    ├── index.tsx               decide a rota inicial pela sessão e pelo rascunho
    ├── onboarding/             (U2)
    ├── kyc/                    (U3)
    ├── status/                 (U3)
    ├── auth/                   (U4)
    └── home.tsx                (U4)
```

## Componentes e serviços

### `RootLayout`
- **Responsabilidade:** montar os provedores e a navegação.
- **Estado:** nenhum próprio.

### `SessionProvider`
- **Estado:** `{ status: 'loading' | 'anonymous' | 'authenticated'; hasDraft: boolean }`.
- **Ao iniciar:**
  1. Lê do `secure-store` os tokens e o token do rascunho.
  2. Define `authenticated` se houver refresh token, ou `anonymous` caso contrário.
  3. Define `hasDraft` se houver token de rascunho.
- **Expõe:** `signIn(tokens)`, `signOut()`, `setDraftToken(token)` e `clearDraft()`.

### `index.tsx` (rota inicial)
- `loading`: mostra o carregamento.
- `authenticated`: as fatias decidem o destino pelo `nextStep` de `GET /v1/accounts/me` (U3 e U4).
- `anonymous` com `hasDraft`: vai para a tela de continuar ou recomeçar (U2, CAD-05).
- `anonymous` sem rascunho: vai para a tela de boas-vindas com "Abrir conta" e "Já tenho conta".

### `api-client` (M5)
- **Configuração:** URL base vinda de `EXPO_PUBLIC_API_URL`.
- **Cabeçalhos:**
  - `Authorization` com o access token nas rotas autenticadas
  - o token do rascunho nas rotas de cadastro (nome do cabeçalho na Code Generation)
  - o ID de correlação gerado pelo app
- **Comportamento:** segue a R9 (renovação única ao receber 401) e a F7.
- **Erros:** converte `application/problem+json` em `ApiProblem` e expõe o `code`.
- **Timeout:** todas as chamadas têm timeout [valor no NFR Design].

### `secure-store` (M6)
- **Chaves:** `session.accessToken`, `session.refreshToken`, `registration.draftToken`.
- **Armazenamento:** usa o armazenamento seguro do sistema (Keychain no iOS, Keystore no Android). Nunca usa armazenamento comum (OWASP MASVS).
- **Limpeza:** `clearSession()` apaga os tokens de sessão, e `clearDraft()` apaga o token do rascunho.

### `ErrorBoundary` e `GenericErrorScreen`
- **Comportamento:** mostra "Algo deu errado. Tente novamente." e um botão para recarregar. Nunca mostra o detalhe técnico.
- **Automação:** `testID="generic-error-retry-button"`.

## Regras de interface comuns

- **testID:** todo elemento interativo tem um `testID` no formato `{tela}-{elemento}-{papel}`, por exemplo `login-submit-button` (regra de automação da Code Generation).
- **Erros por `code`:** as mensagens para o usuário vêm de um mapa no app, em pt-br. O `detail` do backend nunca é exibido direto.
- **Carregamento:** botões de ação ficam desabilitados durante a requisição, para evitar envio duplicado.

## Integrações com o backend

| Serviço do app | Endpoint | Unidade que implementa o endpoint |
|---|---|---|
| `api-client` (renovação) | `POST /v1/auth/sessions/refresh` | U4. Até lá, a renovação falha e leva ao login. |
| `index.tsx` | `GET /v1/accounts/me` | U3 |
| Health do app | Nenhum | |
