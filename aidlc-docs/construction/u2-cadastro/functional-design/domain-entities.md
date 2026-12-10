# Entidades: U2 Cadastro e credenciais

Decisões do `u2-cadastro-functional-design-plan.md`: o usuário aceitou as 11 recomendações (todas as respostas foram A).

Convenções:
- Os identificadores são UUID.
- As datas e horas ficam em UTC, no tipo `timestamptz`.
- O CPF é guardado na forma canônica, com 11 dígitos.
- Valores em dinheiro ficam em centavos.

---

## E1. Rascunho do cadastro (`registration_drafts`)

| Campo | Tipo | Regra |
|---|---|---|
| `id` | UUID | |
| `token_hash` | texto, único | SHA-256 do token do rascunho. O token em si só existe no aparelho. |
| `cpf`, `full_name`, `birth_date`, `email`, `monthly_income_cents` | dados pessoais, opcionais | Preenchidos na etapa de dados pessoais |
| `cep`, `street`, `number`, `complement`, `district`, `city`, `uf` | endereço, opcionais | Preenchidos na etapa de endereço |
| `phone_e164` | texto, opcional | `+55DDXXXXXXXXX` |
| `phone_verified_at` | data e hora, opcional | Limpo se o celular mudar |
| `consents` | JSON, opcional | Lista `{ documentType, documentVersion, acceptedAt }`, com o horário do servidor (R-CON-03) |
| `created_at`, `updated_at` | data e hora | |
| `expires_at` | data e hora | `updated_at + 7 dias`, renovado a cada alteração |
| `completed_at`, `account_id` | opcionais | Preenchidos na criação da conta. Os dados pessoais são apagados nesse momento (R-ACC-07). |

**Etapa atual** (`step`), calculada e não guardada: `PERSONAL_DATA`, `ADDRESS`, `PHONE`, `PHONE_CODE`, `PASSWORD` ou `CONSENTS`. É a primeira etapa ainda incompleta.

## E2. Código do celular (`phone_verification_codes`)

| Campo | Tipo | Regra |
|---|---|---|
| `id` | UUID | |
| `draft_id` | UUID | Rascunho dono do código |
| `phone_e164` | texto | Celular para o qual o código foi gerado |
| `code_hash` | texto | HMAC-SHA256 do código com um segredo do servidor (`PHONE_CODE_PEPPER`), para que o código não possa ser descoberto a partir do banco |
| `attempts` | inteiro, de 0 a 5 | Erros neste código |
| `expires_at` | data e hora | Criação mais 10 minutos |
| `consumed_at`, `invalidated_at` | opcionais | Código usado com sucesso ou invalidado |
| `created_at` | data e hora | |

## E3. Documento de consentimento (`consent_documents`)

| Campo | Tipo | Regra |
|---|---|---|
| `document_type` | `TERMS_OF_USE` ou `PRIVACY_POLICY` | |
| `version` | texto semver | Chave única junto com o tipo |
| `title`, `content` | texto | Textos de exemplo do workshop (FR-05) |
| `content_hash` | texto | SHA-256 do `content` em UTF-8, calculado na publicação |
| `published_at` | data e hora | |

Os documentos só recebem inserções. Uma versão publicada nunca é alterada. Uma nova versão é uma nova linha.

**Versão vigente** (`consent_document_current`, definida no NFR Design): `document_type` como chave e `version`. É a única tabela de consentimento que pode ser atualizada, e só para apontar a nova versão vigente.

## E4. Registro de aceite (`consent_records`)

| Campo | Tipo | Regra |
|---|---|---|
| `id` | UUID | |
| `account_id` | UUID | |
| `document_type`, `document_version` | | |
| `document_hash` | texto | Igual ao `content_hash` da versão aceita, conferido na gravação |
| `accepted_at` | data e hora | Horário do servidor no momento do aceite (R-CON-03) |
| `record_hash` | texto | SHA-256 do JSON canônico (R-CON-05) |
| `record_hash_version` | inteiro | 1 |
| `created_at` | data e hora | |

Este registro é **imutável**: a aplicação só pode inserir. Um gatilho no banco recusa `UPDATE` e `DELETE` (R-CON-06).

## E5. Conta (`accounts`)

| Campo | Tipo | Regra |
|---|---|---|
| `id` | UUID | É também o nome de usuário no Cognito (U1b, pergunta 6) |
| `cpf` | texto, **único** | |
| `full_name`, `birth_date`, `email`, `monthly_income_cents` | | Copiados do rascunho |
| endereço | | Copiado do rascunho |
| `phone_e164`, `phone_verified_at` | | |
| `status` | `AGUARDANDO_VALIDACAO`, `EM_ANALISE`, `APROVADA`, `NEGADA` | Nasce como `AGUARDANDO_VALIDACAO` |
| `kyc_retry_count` | inteiro, padrão 0 | Usado pela U3 (FR-16) |
| `created_at`, `updated_at` | | |

## E6. Histórico de status (`account_status_history`)

| Campo | Tipo | Regra |
|---|---|---|
| `id` | UUID | |
| `account_id` | UUID | |
| `from_status` | opcional | Nulo na criação |
| `to_status` | status | |
| `origin` | `cadastro`, `webhook`, `consulta_periodica`, `mock`, `nova_tentativa` | A U2 usa só `cadastro` |
| `event_id` | texto, opcional | |
| `occurred_at` | data e hora | |

Imutável, como o registro de aceite.

## E7. Contador de taxa (`rate_limit_counters`)

| Campo | Tipo | Regra |
|---|---|---|
| `bucket` | texto | Nome do limite, por exemplo `draft:create:ip` |
| `subject_hash` | texto | HMAC do IP, do CPF ou do celular, com segredo do servidor. O valor original não é guardado. |
| `window_start` | data e hora | Início da janela fixa |
| `count` | inteiro | |

A chave primária é `(bucket, subject_hash, window_start)`, e o incremento é atômico (`INSERT ... ON CONFLICT DO UPDATE`). As janelas vencidas são apagadas pela limpeza do worker.

## E7b. Intenção de identidade (`identity_intents`, definida no NFR Design)

| Campo | Tipo | Regra |
|---|---|---|
| `account_id` | UUID, chave | Igual ao nome de usuário criado no Cognito |
| `created_at` | data e hora | |
| `failed_attempts` | inteiro | Falhas do `IdentityReconcileJob` |

Não guarda dados pessoais.

## E8. Valores de API

- **`DraftView`:** `{ step, personalData?, address?, phone?, phoneVerified, consents, expiresAt }`
- **`SessionTokens`:** `{ accessToken, refreshToken, accessExpiresIn }`, com `accessExpiresIn` em segundos (900)
- **`AccessClaims`**, extraídos do JWT validado: `{ accountId, tokenUse: 'access', issuedAt, expiresAt }`
