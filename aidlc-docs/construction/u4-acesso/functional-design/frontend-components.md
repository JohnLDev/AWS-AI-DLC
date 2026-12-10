# Componentes do app: U4 Acesso
O app segue o padrão da U2 e da U3: `testID` no formato `{tela}-{elemento}-{papel}`, rótulo de acessibilidade em todo botão e campo, erros por `code`, `accessibilityRole="alert"` nas mensagens e área segura.
## Navegação
```
app/index.tsx
├── sem sessão, sem rascunho ─> boas-vindas (U2)
├── com rascunho ─────────────> onboarding/resume (U2)
└── autenticado ──────────────> GET /v1/accounts/me e navega pelo nextStep (U3)
app/sign-in.tsx   Login com CPF e senha (substitui a tela provisória)
app/home.tsx      Tela inicial (U3 provisória, agora com o primeiro nome)
```
O destino depois do login é o da rota inicial (`/`), que já navega pelo `nextStep` (R-APP-04). A tela de boas-vindas da U2 já tem o botão "Entrar" (`welcome-sign-in-button`) e a tela de CPF já cadastrado tem `personal-data-sign-in-button`.
## Estado e provedores
### `SignInPrefillProvider` (novo, só memória)
- Guarda `cpf: string | null`. `setCpf(cpf)` é chamado pela tela de CPF já cadastrado antes de ir ao login. A tela de login lê o valor uma vez e chama `clear()` (R-APP-02). Nada vai para o armazenamento seguro.
### `authApi` (novo, `src/features/auth/api.ts`)
```ts
login(cpf: string, password: string): Promise<SessionTokens>          // POST /v1/auth/sessions, auth: 'none'
logout(refreshToken: string): Promise<void>                           // DELETE /v1/auth/sessions/current, auth: 'session'
getHome(): Promise<{ firstName: string | null }>                      // GET /v1/home, auth: 'session'
removePushToken(): Promise<void>                                      // DELETE /v1/push-tokens/current (já na API da U3)
```
A renovação (`/v1/auth/sessions/refresh`) continua no cliente HTTP da U1, que já a chama em `401`.
### `useSignOut()` (novo)
Executa R-OUT-02: `removePushToken`, `logout` (cada uma uma tentativa com 5 s, falha ignorada), depois `session.signOut()`, limpa o cache do TanStack (`queryClient.clear()`) e navega para `/sign-in`. Devolve `{ signOut, busy }`; o botão fica desabilitado enquanto a saída corre.
### `useHome()` (novo)
Consulta `GET /v1/home` e, em `403 ACCOUNT_NOT_APPROVED`, invalida `['account','me']` para a rota inicial redirecionar (R-HOM-02).
## Telas e componentes
| Tela ou componente | Elementos e ações | Endpoint | Tratamentos |
|---|---|---|---|
| `sign-in` | Título "Entrar". Campo CPF (máscara, teclado numérico, validação dos dígitos verificadores). Campo senha (oculto, sem "mostrar senha" no escopo). Botão "Entrar". Link "Abrir conta" para o cadastro. Sem "Esqueci a senha" (R-APP-06). | `POST /v1/auth/sessions`, depois `GET /v1/accounts/me` | Ver abaixo. |
| `SignOutButton` | Botão "Sair" de canto, com `accessibilityLabel="Sair"`. Mostrado nas telas do KYC, espera, em análise, negada e inicial (R-APP-07). | `DELETE /v1/push-tokens/current`, `DELETE /v1/auth/sessions/current` | Falha ignorada (R-OUT-02). |
| `home` | "Bem-vinda, {firstName}" (ou só "Bem-vinda" se `firstName` for nulo) e "Sua conta foi aprovada." | `GET /v1/home` | `403` redireciona. |
### Tratamentos da tela `sign-in`
| Situação | O que o app faz |
|---|---|
| CPF inválido | Erro no campo "CPF inválido." e botão desabilitado (R-APP-01). |
| `INVALID_CREDENTIALS` | "CPF ou senha inválidos", sem dizer qual dos dois. O campo de senha é limpo. |
| `LOGIN_LOCKED` | "Muitas tentativas. Tente de novo a partir de HH:MM" (com a data se não for hoje), no fuso do aparelho. O botão "Entrar" fica desabilitado até `retryAt` (R-APP-03). |
| `RATE_LIMITED` | "Muitas tentativas. Tente novamente em instantes." com o horário de `retryAt`. |
| `PROVIDER_UNAVAILABLE`, `NETWORK_ERROR`, `TIMEOUT` | Mensagem genérica de serviço indisponível ou sem conexão, com o botão "Entrar" disponível. |
| Chegada depois de sessão vencida | Faixa "Sua sessão expirou. Entre novamente." (R-APP-05). O cliente da U1 marca o motivo no estado da sessão. |
| Sucesso | `session.signIn(tokens)`, `router.replace('/')`. Registro do push na próxima abertura autenticada (R-PSH-03 da U3). |
### Fluxo da tela `sign-in`
1. Lê o CPF do `SignInPrefillProvider`, se houver, e o apaga.
2. A pessoa preenche. O botão só habilita com CPF válido e senha preenchida.
3. Ao tocar em "Entrar", o botão fica ocupado (um envio por vez) e chama `login`.
4. Sucesso: grava a sessão e vai para `/`. Erro: mostra a mensagem da tabela acima.
5. A senha só existe no estado do campo e é apagada depois do envio (R-APP-02). Nenhum log do app leva CPF nem senha.
## Acessibilidade e automação
- `testID`: `sign-in-screen`, `sign-in-cpf-input`, `sign-in-cpf-error`, `sign-in-password-input`, `sign-in-submit-button`, `sign-in-error`, `sign-in-locked-text`, `sign-in-session-expired-text`, `sign-in-open-account-button`, `{tela}-sign-out-button` e `home-first-name-text`.
- Os campos usam `textContentType` e `autoComplete` de usuário e senha para o gerenciador de senhas do sistema, sem nunca preenchê-los por conta própria.
- O Appium (iOS) cobre: login em cada status (CPF terminado em 0 a 9 com o mock), erro de credencial, bloqueio na 3ª tentativa, e logout. O bloqueio usa um CPF de conta nova para não bloquear os cenários do KYC.
## Dependências novas do app
Nenhuma. A tela usa os componentes comuns de `features/onboarding/ui.tsx` e os módulos de sessão e API que já existem.
