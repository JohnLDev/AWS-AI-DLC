# Regras: U1 Plataforma

## R1. Ambientes e trava de mock (NFR-SEC-12)

- **R1.1:** os ambientes permitidos são `local` e `workshop`.
- **R1.2:** se `APP_ENV` estiver ausente ou tiver outro valor, o processo **não inicia**. O motivo é registrado em log. Isso é falha fechada (SECURITY-15).
- **R1.3:** os mocks (`kycMock`, `phoneCodeSimulated` e os adapters `mock`) só podem ficar ligados quando `appEnv` está em `local` ou `workshop`. Quando um ambiente `production` for criado, ele entra na lista de ambientes, mas **não** na lista dos que aceitam mock.
- **R1.4:** em todo ambiente, os mocks ficam **desligados por padrão**. Para ligar, é preciso uma configuração explícita.
- **R1.5:** na inicialização, o processo registra em log o ambiente e quais mocks estão ligados, sem valores de segredos.
- **R1.6:** segredos vêm do Secrets Manager. Só no ambiente `local` eles podem vir de um arquivo `.env`, que não entra no repositório.

## R2. Formato de erro (RFC 9457)

- **R2.1:** toda resposta de erro usa `Content-Type: application/problem+json`, com os campos de `ApiProblem` (E2).
- **R2.2:** `instance` sempre traz o ID de correlação, o mesmo que aparece nos logs daquela requisição.
- **R2.3:** `code` é estável. Mudar o significado de um `code` existente é proibido, mas é permitido criar códigos novos.
- **R2.4:** os erros não tratados viram `500` com `code: INTERNAL_ERROR` e uma mensagem genérica. O detalhe completo vai só para o log, sem dados pessoais (SECURITY-09, SECURITY-15).
- **R2.5:** `VALIDATION_FAILED` lista os campos inválidos e o código de cada erro, sem repetir o valor enviado.
- **R2.6:** a resposta não revela se um recurso de outra pessoa existe. Para recursos de terceiros, a resposta é `404` ou `403`, conforme a rota [definir no Functional Design de cada unidade].

## R3. ID de correlação

- **R3.1:** toda requisição recebe um ID de correlação. Se o cliente enviar um ID num cabeçalho [nome na Code Generation] e ele tiver formato UUID válido, o backend reaproveita. Caso contrário, gera um novo.
- **R3.2:** o ID aparece em todo log da requisição, no `instance` dos erros e no cabeçalho da resposta.
- **R3.3:** eventos do outbox e rotinas do worker carregam o ID de correlação de origem, quando houver.

## R4. Health checks (RESILIENCY-06)

- **R4.1:** o target group do ALB usa só o `/health`.
- **R4.2:** o `/health/deep` verifica só o PostgreSQL, com uma consulta simples e timeout curto [valor no NFR Design]. Ele serve para monitoramento e alarmes, não para o ALB.
- **R4.3:** Didit, Cognito e Expo não entram nos health checks. A saúde deles é acompanhada pelos circuit breakers e pelas métricas.
- **R4.4:** o worker não recebe tráfego. A saúde dele é medida pela execução das rotinas (E4) e por um alarme quando uma rotina fica sem executar além do esperado.

## R5. Outbox

- **R5.1:** o evento é gravado na **mesma transação** da mudança que o origina. Se a transação falha, o evento não existe.
- **R5.2:** o evento nasce como `PENDENTE`, com `attempts = 0` e `nextAttemptAt = agora`.
- **R5.3:** transições permitidas:
  - `PENDENTE` → `ENTREGUE`: o consumidor terminou com sucesso.
  - `PENDENTE` → `PENDENTE`: a tentativa falhou e ainda está abaixo do limite. `attempts` aumenta em 1 e `nextAttemptAt` avança com espera crescente.
  - `PENDENTE` → `FALHOU`: a tentativa falhou e atingiu o limite [valor no NFR Design]. Isso gera alarme.
  - `ENTREGUE` e `FALHOU` são estados finais.
- **R5.4:** os eventos `ENTREGUE` e `FALHOU` **nunca são apagados** e servem como registro. Por isso, o `payload` não pode ter dados pessoais.
- **R5.5:** a entrega é **pelo menos uma vez**. O consumidor precisa ser idempotente pelo `id` do evento.
- **R5.6:** as 2 tasks do worker nunca entregam o mesmo evento ao mesmo tempo (trava por evento).
- **R5.7:** a ordem entre eventos da mesma conta é a de criação. Os detalhes ficam no NFR Design.

## R6. Execução única das rotinas

- **R6.1:** cada rotina do worker tem uma trava própria no PostgreSQL.
- **R6.2:** se a trava estiver com a outra task, a execução é pulada (`PULADA_SEM_TRAVA`), sem erro.
- **R6.3:** se a task que tem a trava cair, a trava é liberada automaticamente. Os detalhes ficam no NFR Design.
- **R6.4:** toda execução registra início, fim e resultado (E4), para métricas.

## R7. CPF (pacote compartilhado)

- **R7.1:** o CPF é aceito com máscara (`529.982.247-25`) ou sem máscara (`52998224725`). A normalização remove pontos, hífen e espaços.
- **R7.2:** depois da normalização, o CPF precisa ter exatamente 11 dígitos numéricos.
- **R7.3:** CPFs com os 11 dígitos iguais são rejeitados.
- **R7.4:** os dois dígitos verificadores precisam conferir pelo algoritmo padrão do CPF.
- **R7.5:** o CPF é guardado e comparado sempre na forma canônica, com 11 dígitos.
- **R7.6:** em log, o CPF aparece só mascarado (`***.***.***-25`).
- **R7.7:** os utilitários de teste geram CPFs válidos e permitem escolher o último dígito, como pede o FR-09.

## R8. Idade

- **R8.1:** a data de nascimento é uma data sem horário.
- **R8.2:** a data de hoje é calculada no fuso `America/Sao_Paulo`.
- **R8.3:** a pessoa tem 18 anos ou mais se a data em que completa 18 anos é menor ou igual a hoje.
- **R8.4:** quem nasceu em 29 de fevereiro completa anos em 1º de março nos anos não bissextos. A base é o Código Civil, art. 132, § 3º: quando falta o dia correspondente, o prazo em anos vence no dia seguinte. *(A confirmar com o jurídico.)*
- **R8.5:** datas no futuro e datas inválidas, como `2026-02-30`, são rejeitadas.

## R9. Sessão no app

- **R9.1:** ao receber `401` numa rota autenticada, o cliente tenta **uma** renovação com o refresh token e repete a chamada original uma vez.
- **R9.2:** chamadas que recebem `401` durante uma renovação em andamento esperam essa renovação. Só existe uma renovação por vez.
- **R9.3:** se a renovação falhar, o app apaga os tokens do armazenamento seguro e leva para o login.
- **R9.4:** o cliente nunca tenta renovar durante a chamada de renovação nem durante o login, para evitar laço.

---

## Propriedades testáveis (PBT-01)

| Componente | Propriedade | Categoria |
|---|---|---|
| CPF | Todo CPF gerado com dígitos verificadores corretos é aceito | Invariante |
| CPF | Alterar qualquer um dos 11 dígitos de um CPF válido faz a validação falhar | Invariante |
| CPF | `normalize(format(cpf)) = cpf` para todo CPF canônico | Ida e volta (PBT-02) |
| CPF | `normalize(normalize(x)) = normalize(x)` | Idempotência (PBT-04) |
| CPF | A máscara de log nunca contém mais que os 2 últimos dígitos | Invariante |
| Idade | Para todo nascimento e toda data de hoje, `isAdult` é verdadeiro se e só se a data dos 18 anos é menor ou igual a hoje | Oráculo (PBT-05), comparado a uma implementação simples por ano, mês e dia |
| Idade | Se `isAdult(nascimento, hoje)`, então `isAdult(nascimento, amanhã)` | Invariante (monotonia) |
| Outbox | Em qualquer sequência de resultados de entrega, `attempts` nunca diminui, `ENTREGUE` e `FALHOU` são finais e `FALHOU` só aparece no limite | Stateful (PBT-06) |
| Outbox | O payload de qualquer evento gerado não contém campos de dados pessoais | Invariante |
| Erro | Para qualquer exceção não tratada, a resposta tem `status` 500, `code` `INTERNAL_ERROR` e nenhum texto da exceção | Invariante |
| Configuração | Para qualquer combinação de `APP_ENV` e sinalizadores, o processo só inicia se `APP_ENV` for válido e os mocks ligados forem permitidos nesse ambiente | Invariante |

**Sem propriedades para PBT:** health checks e ID de correlação. Os dois têm comportamento direto, coberto por testes de exemplo.
