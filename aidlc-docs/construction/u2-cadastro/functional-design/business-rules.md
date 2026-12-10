# Regras: U2 Cadastro e credenciais

## Rascunho (CAD-05, FR-13)

- **R-DRF-01:** o rascunho é criado sem dados. O backend gera um token aleatório de 32 bytes (base64url), devolve o token uma única vez e guarda só o SHA-256 dele.
- **R-DRF-02:** o app envia o token no cabeçalho `X-Registration-Token`. Token inválido, de outro rascunho, expirado ou de rascunho concluído recebe sempre a mesma resposta: `404 DRAFT_NOT_FOUND`, sem revelar o motivo.
- **R-DRF-03:** o rascunho vale 7 dias contados da última alteração. Cada alteração renova `expires_at`.
- **R-DRF-04:** o worker apaga, a cada hora, os rascunhos expirados e os concluídos há mais de 24 horas, junto com os códigos de celular deles (`DraftCleanupJob`).
- **R-DRF-05:** "Recomeçar cadastro" apaga o rascunho e os códigos dele na hora (`DELETE`). O app apaga o token do aparelho.
- **R-DRF-06:** a etapa atual é a primeira incompleta, na ordem:
  1. dados pessoais
  2. endereço
  3. celular
  4. código
  5. senha
  6. aceites

  A pessoa pode voltar e alterar etapas anteriores sem perder as seguintes. A exceção é trocar o celular, que exige confirmar de novo.
- **R-DRF-07:** a senha **nunca** é guardada no rascunho. Ela só trafega na criação da conta (e na pré-checagem R-PWD-05, sem gravação).

## Dados pessoais (CAD-01, CAD-02)

- **R-PER-01:** o nome completo tem de 3 a 120 caracteres e pelo menos 2 palavras. Aceita só letras (com acento), espaços, apóstrofo e hífen. É guardado sem espaços nas pontas e com espaços internos reduzidos a um.
- **R-PER-02:** o CPF segue as regras R7 da U1.
- **R-PER-03:** a idade mínima é 18 anos, com as regras R8 da U1. Ela é verificada ao salvar os dados pessoais e de novo na criação da conta, para o caso de rascunhos antigos.
- **R-PER-04:** o e-mail tem até 254 caracteres e formato válido. É guardado em minúsculas e não é confirmado (FR-01).
- **R-PER-05:** a renda mensal é um inteiro em centavos, de 1 a 1.000.000.000 (até R$ 10.000.000,00).
- **R-PER-06 (CAD-02, decisão 4A):** ao salvar os dados pessoais, se o CPF já tem conta, a resposta é `409 CPF_ALREADY_REGISTERED`. O app mostra "Se você já tem conta, entre com CPF e senha". A enumeração fica contida pelo R-RL-02 e por um alarme.
- **R-PER-07:** vários rascunhos podem ter o mesmo CPF (aparelhos diferentes). A unicidade é garantida só na conta (R-ACC-04).

## Endereço (CAD-03)

- **R-ADR-01:** o CEP tem 8 dígitos e aceita máscara.
- **R-ADR-02:** a UF precisa estar na lista das 27.
- **R-ADR-03:** tamanhos: logradouro até 120, número até 10, complemento até 60 (opcional), bairro até 60 e cidade até 60. Todos os campos são normalizados como o nome.

## Celular (CAD-04, FR-03)

- **R-PHN-01:** só aceita celular brasileiro. O DDD precisa ser válido (11 a 99, pela lista da Anatel) e o número precisa ter 9 dígitos começando com 9. A entrada aceita máscara e é guardada em E.164 (`+55DDXXXXXXXXX`).
- **R-PHN-02:** o código tem 6 dígitos numéricos gerados por fonte criptográfica e vale 10 minutos.
- **R-PHN-03:** um código novo invalida os anteriores do mesmo rascunho.
- **R-PHN-04:** no máximo 5 erros por código. No 5º erro o código é invalidado (`TOO_MANY_ATTEMPTS`) e é preciso pedir outro.
- **R-PHN-05:** um novo código só pode ser pedido 60 segundos depois do anterior. O limite é de 5 códigos por celular por hora e 10 por rascunho por dia. Acima disso, a resposta é `429 RATE_LIMITED` com `retryAt`.
- **R-PHN-06:** o código é conferido em tempo constante sobre o HMAC.
- **R-PHN-07:** trocar o celular depois de confirmado limpa `phone_verified_at`.
- **R-PHN-08 (workshop):** com `FLAG_PHONE_CODE_SIMULATED=true`, nenhum SMS é enviado e o código é sempre `000000`.
  - O código fixo foi escolhido em vez de mostrar o código no log, porque códigos não podem aparecer em log (SECURITY-03).
  - A trava da U1 impede a simulação fora de `local` e `workshop`.
- **R-PHN-09:** sem simulação, o envio usa o port `PhoneCodeSender`. O envio real de SMS está fora do escopo do workshop (FR-03). O adapter real recusa a inicialização até ser implementado.

## Senha (CRED-01, FR-04)

- **R-PWD-01:** a senha tem de 8 a 128 caracteres e aceita qualquer caractere Unicode.
- **R-PWD-02:** a senha não pode conter os 11 dígitos do CPF nem a data de nascimento nos formatos `DDMMAAAA`, `AAAAMMDD` e `DDMMAA`.
- **R-PWD-03:** não há exigência de maiúscula, número ou símbolo (NIST SP 800-63B).
- **R-PWD-04:** a senha é checada na Pwned Passwords com k-anonimato.
  - O backend envia só os 5 primeiros caracteres hexadecimais do SHA-1 da senha.
  - Uma senha que aparece na lista é recusada com `422 BREACHED_PASSWORD`.
  - Timeout de 2 s. Se a API falhar, o cadastro segue e o backend registra o evento `PWNED_CHECK_UNAVAILABLE` (U1b, pergunta 6).
- **R-PWD-05:** a pré-checagem `POST /v1/password-checks` aplica R-PWD-01 a R-PWD-04 sem guardar nada, para avisar a pessoa antes dos aceites. A criação da conta repete a checagem.
- **R-PWD-06:** a senha não aparece em log, em erro ou no outbox. No app, ela fica só em memória, entre a tela de senha e o envio.

## Aceites (CRED-02, CRED-03, FR-05)

- **R-CON-01:** o app exibe a versão vigente dos Termos de uso e da Política de privacidade, com título, texto e versão.
- **R-CON-02:** os dois documentos precisam ser aceitos. Sem os dois, a conta não é criada (`409 DRAFT_INCOMPLETE`).
- **R-CON-03 (decisão 10A):**
  - O app envia `{ documentType, documentVersion }` quando a pessoa toca em "Aceitar".
  - O backend confere se a versão é a vigente. Se não for, responde `422 DOCUMENT_VERSION_NOT_CURRENT`.
  - O backend guarda no rascunho o horário do próprio servidor. Hash e horário enviados pelo app são ignorados.
- **R-CON-04:** se a versão vigente mudar antes da criação da conta, o aceite antigo deixa de valer e a pessoa precisa aceitar a nova versão (`409 DRAFT_INCOMPLETE`, com `missingSteps: ['CONSENTS']`).
- **R-CON-05 (decisão 9A):**
  - `record_hash = SHA-256(JSON canônico)`.
  - O JSON canônico tem as chaves em ordem alfabética, sem espaços, em UTF-8: `accountId`, `acceptedAt` (ISO 8601 com milissegundos e `Z`), `documentHash`, `documentType`, `documentVersion` e `id`.
  - `record_hash_version = 1`.
- **R-CON-06:**
  - Registros de aceite e documentos publicados não podem ser alterados nem apagados.
  - Um gatilho no banco garante isso. As permissões da role da aplicação reforçam a regra na U1b.
- **R-CON-07 (verificação):** `verifyAcceptance(id)` recalcula o hash do texto da versão e o hash do registro e informa se os dois conferem.

## Criação da conta (CRED-04, FR-06)

- **R-ACC-01:** a conta exige o rascunho completo: dados pessoais, endereço, celular confirmado e os dois aceites vigentes. Faltando algo, a resposta é `409 DRAFT_INCOMPLETE` com `missingSteps`.
- **R-ACC-02:** a idade e o CPF único são verificados de novo na criação.
- **R-ACC-03:** sequência e compensação:
  1. O backend gera o `accountId`.
  2. Cria o usuário no Cognito com o nome de usuário igual ao `accountId`.
  3. Abre uma transação que insere a conta (status `AGUARDANDO_VALIDACAO`), o histórico (origem `cadastro`) e os registros de aceite, e marca o rascunho como concluído.
  4. Se a transação falhar, o backend apaga o usuário no Cognito.
  5. Se a compensação também falhar, registra `IDENTITY_ORPHANED` com o `accountId` e gera alarme.
- **R-ACC-04:**
  - A garantia final de CPF único é a restrição única no banco.
  - Se duas criações simultâneas usarem o mesmo CPF, uma vence e a outra recebe `409 CPF_ALREADY_REGISTERED`. O usuário do Cognito criado pela perdedora é removido na compensação.
- **R-ACC-05 (decisão 8A):**
  - Depois da transação, o backend autentica no Cognito com a senha (`AdminInitiateAuth`).
  - A resposta `201` traz `{ accountId, status, nextStep: 'START_KYC', tokens }`.
  - Se a autenticação falhar, a conta já existe. A resposta é `201` sem `tokens` e com `nextStep: 'SIGN_IN'`, e a pessoa entra pelo login da U4.
- **R-ACC-06 (repetição segura):** se o app repetir o `POST /v1/accounts` com o mesmo token de um rascunho já concluído e a mesma senha, o backend autentica de novo e devolve a mesma conta com tokens novos. Isso cobre falhas de rede na resposta. Com outra senha, a resposta é `401 INVALID_CREDENTIALS`.
- **R-ACC-07 (LGPD):** na conclusão, o rascunho fica só com `id`, `token_hash`, `account_id` e `completed_at`. Todos os dados pessoais e os aceites saem do rascunho e passam a existir só na conta.
- **R-ACC-08:** a criação da conta não publica evento no outbox. O primeiro evento (`AccountStatusChanged`) é da U3.

## Sessão e autenticação de rotas (base para U3 e U4)

- **R-AUT-01:**
  - O middleware `jwt` valida em toda requisição a assinatura (JWKS do Cognito, ou chave de desenvolvimento no mock), `exp`, `iss`, `client_id` e `token_use = access`.
  - O `sub` vira `res.locals.accountId`.
  - Qualquer falha responde `401 UNAUTHORIZED`.
- **R-AUT-02:** o access token dura 15 minutos e o refresh token dura 7 dias (FR-12). A configuração fica no Cognito (U1b) e no mock.
- **R-AUT-03 (mock local):**
  - O adapter mock guarda os usuários em memória, com a senha protegida por scrypt.
  - Ele emite JWTs RS256 com uma chave gerada na inicialização.
  - Reiniciar o backend apaga esses usuários, o que é aceito no ambiente `local`.
  - O mock é bloqueado fora de `local` e `workshop` pela trava da U1.

## Limites de taxa (decisão 5A)

| ID | Limite | Valor inicial |
|---|---|---|
| R-RL-01 | Criação de rascunho por IP | 10 por hora |
| R-RL-02 | CPFs diferentes consultados em dados pessoais por IP (CAD-02) | 20 por hora |
| R-RL-03 | Criação de conta por IP | 5 por hora |
| R-RL-04 | Pré-checagem de senha por rascunho | 20 por hora |
| R-RL-05 | Código do celular | R-PHN-05 |

- Todos os valores são configuráveis por ambiente (SSM ou `.env`). No workshop, o time pode estar no mesmo IP, e os limites por IP podem ser aumentados sem mudar o código.
- Quando o limite estoura, a resposta é `429 RATE_LIMITED` com `retryAt` e o backend emite a métrica `RateLimited`, com o nome do limite como dimensão. Essa métrica alimenta o alarme de enumeração.

## Códigos de erro da U2

| HTTP | `code` | Quando |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Schema inválido (lista de campos, regra R2.5 da U1) |
| 404 | `DRAFT_NOT_FOUND` | R-DRF-02 |
| 409 | `CPF_ALREADY_REGISTERED` | R-PER-06, R-ACC-04 |
| 409 | `DRAFT_INCOMPLETE` | R-ACC-01, R-CON-04 (com `missingSteps`) |
| 410 | `CODE_EXPIRED` | Código vencido |
| 422 | `UNDERAGE` | R-PER-03 |
| 422 | `WRONG_CODE` | Código errado (com `attemptsLeft`) |
| 422 | `TOO_MANY_ATTEMPTS` | R-PHN-04 |
| 422 | `NO_ACTIVE_CODE` | Verificação sem código pendente |
| 422 | `WEAK_PASSWORD` | R-PWD-01, R-PWD-02 (com `reasons`) |
| 422 | `BREACHED_PASSWORD` | R-PWD-04 |
| 422 | `DOCUMENT_VERSION_NOT_CURRENT` | R-CON-03 |
| 401 | `INVALID_CREDENTIALS` | R-ACC-06 com senha diferente |
| 401 | `UNAUTHORIZED` | R-AUT-01 |
| 429 | `RATE_LIMITED` | Limites |
| 503 | `PROVIDER_UNAVAILABLE` | Cognito indisponível ou circuit breaker aberto |

---

## Propriedades testáveis (PBT-01)

| Componente | Propriedade | Categoria |
|---|---|---|
| Celular | `normalizePhone(formatPhone(p)) = p` para todo E.164 brasileiro válido | Ida e volta (PBT-02) |
| Celular | `normalizePhone` é idempotente | Idempotência (PBT-04) |
| Nome e textos | Normalizar duas vezes dá o mesmo resultado, e o resultado nunca tem espaços duplos ou nas pontas | Idempotência, Invariante |
| Senha | Toda senha que contém os 11 dígitos do CPF ou a data de nascimento num formato proibido é recusada | Invariante |
| Senha | O prefixo enviado à Pwned Passwords tem sempre 5 caracteres hexadecimais e é prefixo do SHA-1 da senha | Invariante |
| Hash do aceite | Serializar o registro na forma canônica e ler de volta recupera os mesmos campos | Ida e volta (PBT-02) |
| Hash do aceite | Alterar qualquer campo do registro muda o `record_hash`, e o mesmo registro gera sempre o mesmo hash | Invariante, determinismo |
| Código do celular | Em qualquer sequência de tentativas, `attempts` nunca passa de 5, e o código fica inválido depois de usado, vencido ou com 5 erros | Stateful (PBT-06), com modelo |
| Etapa do rascunho | A etapa calculada é sempre a primeira incompleta, e completar uma etapa nunca faz a etapa atual voltar | Invariante |
| Limite de taxa | Em qualquer sequência de chamadas na mesma janela, o número de chamadas permitidas nunca passa do limite | Stateful (PBT-06) |
| Token do rascunho | O hash guardado nunca é igual ao token e é determinístico | Invariante |

**Sem propriedades para PBT:** middleware JWT e adapters de Cognito e Pwned Passwords. Eles são cobertos por testes de exemplo e de integração com mocks.
