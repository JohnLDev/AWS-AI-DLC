# Componentes do app: U2 Cadastro e credenciais

## Navegação (decisão 11A)

```
app/index.tsx
├── welcome ─ "Abrir conta" ─> onboarding/personal-data
└── resume-draft ─> onboarding/resume
app/onboarding/
├── _layout.tsx           OnboardingProvider (estado do fluxo) e barra de progresso
├── resume.tsx            Continuar ou recomeçar (CAD-05)
├── personal-data.tsx     Etapa 1 de 6 (CAD-01, CAD-02)
├── address.tsx           Etapa 2 de 6 (CAD-03)
├── phone.tsx             Etapa 3 de 6 (CAD-04)
├── phone-code.tsx        Etapa 4 de 6 (CAD-04)
├── password.tsx          Etapa 5 de 6 (CRED-01)
└── consents.tsx          Etapa 6 de 6 (CRED-02) e criação da conta (CRED-04)
```

Ao concluir, o app vai para `kyc/start`, a tela da U3. Até a U3 existir, essa rota mostra um aviso.

## Estado

### `OnboardingProvider`
- `draft: DraftView | null`, vindo do `GET /v1/registration-drafts/current` (TanStack Query).
- `password: string | null`, **só em memória** (R-PWD-06). É limpo ao criar a conta, ao recomeçar e ao sair do fluxo.
- `goToStep(step)`: navega para a tela da etapa.
- Ao abrir o app com rascunho, o provider leva para a tela `resume`. Com `DRAFT_NOT_FOUND` (rascunho expirado), ele apaga o token e volta às boas-vindas.

### Formulários
- Cada tela mantém o estado local do formulário, iniciado com os dados do `draft`, de modo que "Voltar" não perde dados (CAD-03).
- A validação no app usa as mesmas regras do `packages/shared`: CPF, idade, nome, celular e CEP. A validação do backend continua valendo.
- O botão "Continuar" fica desabilitado enquanto há erro ou requisição em andamento, para evitar envio duplicado.
- Os erros vêm do `code` (mapa pt-br) e, em `VALIDATION_FAILED`, aparecem ao lado do campo indicado em `fields`.

## Telas

| Tela | Campos e ações | Endpoint | Tratamentos |
|---|---|---|---|
| `personal-data` | nome, CPF (máscara), data de nascimento (DD/MM/AAAA, convertida para ISO), e-mail, renda (máscara de reais, enviada em centavos) | `POST /v1/registration-drafts` (se não houver token) e `PUT .../personal-data` | `CPF_ALREADY_REGISTERED`: mensagem e botão "Entrar". `UNDERAGE`: mensagem de idade mínima. |
| `address` | CEP, logradouro, número, complemento, bairro, cidade, UF (lista) | `PUT .../address` | — |
| `phone` | celular (máscara `(DD) 9XXXX-XXXX`) | `POST .../phone-codes` | `RATE_LIMITED`: contagem até `retryAt` |
| `phone-code` | 6 dígitos, com autopreenchimento do sistema (`textContentType="oneTimeCode"`), "Reenviar" após 60 s | `POST .../phone-verifications` e `POST .../phone-codes` | `WRONG_CODE` com tentativas restantes. `TOO_MANY_ATTEMPTS` e `CODE_EXPIRED`: pedir novo código. |
| `password` | senha e confirmação, com mostrar e ocultar | `POST /v1/password-checks` | `WEAK_PASSWORD` com os motivos. `BREACHED_PASSWORD`: "Essa senha apareceu em vazamentos. Escolha outra." |
| `consents` | texto de cada documento com a versão, botões "Aceitar" e "Criar conta" | `GET /v1/consent-documents/current`, `PUT .../consents` e `POST /v1/accounts` | Sem a senha em memória (app reaberto): volta para `password` (CRED-04). `DRAFT_INCOMPLETE`: vai para a etapa em `missingSteps`. Sucesso: `signIn(tokens)`, `clearDraft()` e vai para `kyc/start`. `nextStep = SIGN_IN`: vai para o login (U4). |
| `resume` | "Continuar cadastro" e "Recomeçar cadastro" (com confirmação) | `GET .../current` e `DELETE .../current` | Recomeçar apaga o rascunho no backend e no aparelho (CAD-05) |

## Acessibilidade e automação
- Todo campo tem `accessibilityLabel`, e os erros são lidos pelo leitor de tela (`accessibilityLiveRegion` e `accessibilityRole="alert"`).
- A barra de progresso informa "Etapa N de 6".
- Os `testID` seguem `{tela}-{elemento}-{papel}`, por exemplo `personal-data-cpf-input` e `consents-create-account-button`.
- Os campos usam `textContentType` e `autoComplete` adequados (nome, e-mail, CEP, telefone, senha nova).
