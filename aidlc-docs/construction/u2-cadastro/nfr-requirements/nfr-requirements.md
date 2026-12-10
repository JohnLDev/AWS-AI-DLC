# Requisitos não funcionais: U2 Cadastro e credenciais

Decisões do `u2-cadastro-nfr-requirements-plan.md`: o usuário aceitou as 6 recomendações (todas as respostas foram A). Os requisitos da U1 continuam valendo e não são repetidos aqui.

## Segurança e LGPD

| ID | Requisito | Regra |
|---|---|---|
| U2-NFR-SEG-01 | Os dados pessoais ficam protegidos pela criptografia do RDS (KMS) e por TLS. Não há criptografia campo a campo no workshop. A criptografia campo a campo (envelope encryption com KMS e HMAC do CPF para busca) fica registrada como evolução para produção, para avaliação do jurídico e do compliance junto com a residência de dados (NFR-SEC-14). | SECURITY-01, LGPD |
| U2-NFR-SEG-02 | Minimização: ao criar a conta, os dados pessoais saem do rascunho (R-ACC-07). Rascunhos vencidos são apagados em até 1 hora (R-DRF-04). Os contadores de taxa e os códigos guardam só HMAC. | LGPD |
| U2-NFR-SEG-03 | JWT validado com a biblioteca **jose**. Só RS256 é aceito, e os algoritmos `none` e HS* são recusados. As verificações são `exp` (tolerância de 30 s de relógio), `iss`, `client_id` e `token_use`. O JWKS fica em cache e é recarregado quando aparece um `kid` desconhecido, no máximo uma vez a cada 30 s. | SECURITY-08 |
| U2-NFR-SEG-04 | `PHONE_CODE_PEPPER` e `RATE_LIMIT_PEPPER` são segredos diferentes no Secrets Manager, com pelo menos 32 bytes aleatórios e sem valor padrão. A ausência de qualquer um impede o processo de iniciar. No `local`, eles vêm do `.env`. A troca é manual, pelo processo de mudança, e invalida só os códigos em andamento e zera as janelas de contagem. | SECURITY-12, SECURITY-15 |
| U2-NFR-SEG-05 | O token do rascunho tem 32 bytes de fonte criptográfica e é guardado como SHA-256. As comparações de token, código e HMAC são feitas em tempo constante. | SECURITY-12 |
| U2-NFR-SEG-06 | O mock do Cognito guarda a senha com scrypt do `node:crypto` (N=16384, r=8, p=1), com salt aleatório de 16 bytes e só em memória. Ele assina JWTs com uma chave RSA de 2048 bits gerada na inicialização e nunca gravada em disco. | SECURITY-12 |
| U2-NFR-SEG-07 | Senha, código, tokens e dados pessoais ficam fora de logs, erros, métricas e do outbox. A lista de campos ocultos do pino ganha `X-Registration-Token` e `password` em qualquer nível. | SECURITY-03 |
| U2-NFR-SEG-08 | Limites de taxa por IP, CPF, celular e rascunho (R-RL-01 a 05), configuráveis por ambiente. A métrica `RateLimited`, com o nome do limite como dimensão, alimenta o alarme de enumeração de CPF (CAD-02). | SECURITY-11, SECURITY-14 |
| U2-NFR-SEG-09 | Imutabilidade dos aceites, dos documentos e do histórico garantida por gatilho no banco. A role da aplicação sem `UPDATE` e `DELETE` nessas tabelas é configurada na U1b. | SECURITY-13 |
| U2-NFR-SEG-10 | Validação de entrada com os schemas zod de `packages/shared`: tamanhos máximos, listas fechadas (UF, tipos de documento) e expressões regulares para CPF, CEP, celular, data e código. | SECURITY-05 |

## Desempenho

| ID | Requisito | Meta |
|---|---|---|
| U2-NFR-DES-01 | `POST /v1/accounts` | p95 abaixo de 3 s, já contando as 2 chamadas ao Cognito e a checagem na Pwned Passwords |
| U2-NFR-DES-02 | `POST /v1/password-checks` | p95 abaixo de 1,5 s |
| U2-NFR-DES-03 | Demais rotas da U2 | Meta da U1: p95 abaixo de 500 ms e p99 abaixo de 2 s |
| U2-NFR-DES-04 | Custo do scrypt no mock | Menos de 100 ms por operação. Só afeta o ambiente `local`. |

## Confiabilidade

| ID | Requisito | Meta |
|---|---|---|
| U2-NFR-CON-01 | Pwned Passwords | Timeout de 2 s. Em falha, o cadastro segue, o evento `PWNED_CHECK_UNAVAILABLE` é registrado e a métrica correspondente é emitida. |
| U2-NFR-CON-02 | Cognito | Política da U1 (5 s e 2 retentativas para erros temporários). Breaker aberto ou falha responde `503 PROVIDER_UNAVAILABLE`. |
| U2-NFR-CON-03 | Criação da conta | Compensação no Cognito (R-ACC-03). Usuário órfão gera o log `IDENTITY_ORPHANED` e alarme. Repetição segura (R-ACC-06). |
| U2-NFR-CON-04 | Concorrência | O CPF único é garantido pela restrição do banco. A confirmação do código acontece com a linha travada. Os contadores de taxa usam incremento atômico. |

## Manutenibilidade e testes

| ID | Requisito | Meta |
|---|---|---|
| U2-NFR-MAN-01 | Schemas e máscaras em `packages/shared`, usados pelo app e pelo backend | Uma única fonte de verdade |
| U2-NFR-MAN-02 | Máscaras próprias (CPF, data, celular, CEP, reais) | Testes de ida e volta e de idempotência (PBT-02, PBT-04) |
| U2-NFR-MAN-03 | Integração com PostgreSQL | Criação de conta concorrente com o mesmo CPF, gatilho de imutabilidade, compensação e limites de taxa |
| U2-NFR-MAN-04 | Cobertura | 80% de linhas em cada workspace, como na U1 |

## Usabilidade

| ID | Requisito | Meta |
|---|---|---|
| U2-NFR-USA-01 | Formulários com react-hook-form e zod | Erro ao lado do campo, lido pelo leitor de tela |
| U2-NFR-USA-02 | Máscaras de entrada | O que a pessoa digita aparece formatado, e o valor enviado é o canônico |
| U2-NFR-USA-03 | Autopreenchimento | `textContentType` e `autoComplete` em nome, e-mail, CEP, telefone, código e senha nova |
