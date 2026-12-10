# Histórias de usuário: Onboarding com KYC (Luby, Projeto 3)

## Convenções

- **Organização:** épicos por funcionalidade:
  - CAD (Cadastro)
  - CRED (Credenciais e aceites)
  - KYC (Validação de identidade)
  - NOT (Notificação)
  - AUT (Autenticação e acesso)
- **Personas:** ver `personas.md`. As histórias são escritas para a P1 (Ana), salvo indicação.
- **Critérios de aceitação:** Gherkin em português. Os casos de abuso entram como cenários negativos.
- **Critérios de workshop:** comportamento com mock. Só valem com o sinalizador de mock ativo e nunca em produção (NFR-SEC-12).
- **SMART:** toda história é específica, mensurável (valores nos cenários), atingível e relevante (requisitos de origem). O T é o tamanho, e toda história cabe em até meio dia (4 h) de uma pessoa.
  - **P:** até 1 h
  - **M:** até 2 h
  - **G:** até 4 h
- **Valores ainda não definidos:** aparecem como `[definir no Functional Design]`. Não foram inventados.
- **Status da conta:** `AGUARDANDO_VALIDACAO`, `EM_ANALISE`, `APROVADA`, `NEGADA` (FR-10).

---

# Épico CAD: Cadastro

## CAD-01: Informar dados pessoais

- **Persona:** P1 Ana
- **História:** Como pessoa que quer abrir conta, quero informar meus dados pessoais uma única vez, para começar o cadastro sem repetir informação.
- **Requisitos de origem:** FR-01, NFR-SEC-04

```gherkin
# language: pt
Funcionalidade: Dados pessoais

  Cenário: Dados válidos
    Dado que estou na tela de dados pessoais
    Quando informo nome completo, um CPF com dígitos verificadores válidos, data de nascimento de quem tem 18 anos ou mais, um e-mail em formato válido e renda mensal maior que zero
    Então avanço para a tela de endereço
    E nenhum desses dados é pedido de novo nas próximas telas

  Cenário: CPF com dígito verificador inválido
    Quando informo um CPF cujos dígitos verificadores não conferem
    Então vejo a mensagem "CPF inválido"
    E não avanço

  Cenário: CPF com todos os dígitos iguais
    Quando informo "111.111.111-11"
    Então vejo a mensagem "CPF inválido"

  Cenário: Menor de 18 anos
    Quando informo uma data de nascimento de quem tem 17 anos e 364 dias na data de hoje
    Então vejo a mensagem de que menores de 18 anos não podem abrir conta
    E não avanço

  Cenário: Exatamente 18 anos hoje
    Quando informo uma data de nascimento de quem completa 18 anos hoje
    Então avanço para a tela de endereço

  Cenário: Data de nascimento no futuro
    Quando informo uma data posterior a hoje
    Então vejo a mensagem "Data de nascimento inválida"

  Cenário: E-mail em formato inválido
    Quando informo "ana@"
    Então vejo a mensagem "E-mail inválido"

  Cenário: Campo acima do tamanho máximo
    Quando informo um nome com mais caracteres que o máximo [definir no Functional Design]
    Então o backend rejeita com 400 em application/problem+json
```

- **Seção técnica**
  - **Validação:** CPF, idade e formatos são validados no app e no backend (zod), com tamanho máximo em todos os campos (SECURITY-05).
  - **Logs:** o CPF aparece mascarado e o nome, a renda e o e-mail não aparecem (SECURITY-03).
  - **Candidatos a PBT:**
    - Invariante: todo CPF gerado com dígitos válidos é aceito.
    - Invariante: alterar qualquer dígito de um CPF válido faz a validação falhar.
    - Fronteira de idade em torno dos 18 anos.
- **SMART:** M

---

## CAD-02: Impedir segundo cadastro com o mesmo CPF

- **Persona:** P1 Ana
- **História:** Como pessoa que já tem conta, quero ser direcionada ao login se tentar me cadastrar de novo, para não criar uma conta duplicada.
- **Requisitos de origem:** FR-01, NFR-SEC-09

```gherkin
# language: pt
Funcionalidade: CPF único

  Cenário: CPF ainda não cadastrado
    Dado que o CPF "529.982.247-25" não tem conta
    Quando avanço da tela de dados pessoais
    Então o cadastro continua

  Cenário: CPF já cadastrado
    Dado que o CPF "529.982.247-25" já tem conta
    Quando avanço da tela de dados pessoais
    Então vejo a mensagem "Se você já tem conta, entre com CPF e senha"
    E vejo a opção de ir para o login

  Cenário negativo: enumeração de CPFs
    Dado que um mesmo cliente consulta CPFs diferentes no cadastro
    Quando ultrapassa o limite de requisições [definir no Functional Design]
    Então o backend responde 429 em application/problem+json
    E o evento é registrado para alarme
```

- **Seção técnica**
  - **Unicidade:** o banco garante CPF único com uma restrição única, não só uma checagem na aplicação.
  - **Rate limiting:** o endpoint público tem rate limiting (SECURITY-11).
  - **Alarme:** P4 recebe alarme quando a taxa de 429 passa do limite (SECURITY-14).
- **SMART:** P

---

## CAD-03: Informar endereço

- **Persona:** P1 Ana
- **História:** Como pessoa que está se cadastrando, quero informar meu endereço, para completar meus dados cadastrais.
- **Requisitos de origem:** FR-02, NFR-SEC-04

```gherkin
# language: pt
Funcionalidade: Endereço

  Cenário: Endereço completo
    Dado que estou na tela de endereço
    Quando informo CEP com 8 dígitos, logradouro, número, bairro, cidade e UF válida
    Então avanço para a tela de celular

  Cenário: Complemento opcional
    Quando deixo o complemento em branco
    Então avanço normalmente

  Cenário: CEP inválido
    Quando informo um CEP com 7 dígitos
    Então vejo a mensagem "CEP inválido"

  Cenário: UF inexistente
    Quando informo a UF "XX"
    Então vejo a mensagem "UF inválida"

  Cenário: Voltar sem perder dados
    Dado que preenchi os dados pessoais
    Quando volto da tela de endereço para a tela de dados pessoais
    Então os dados pessoais continuam preenchidos
```

- **Seção técnica**
  - **Validação:** as UFs são validadas contra uma lista fechada (allowlist), e todos os campos têm tamanho máximo.
  - **Escopo:** a busca de endereço pelo CEP está fora do escopo.
- **SMART:** P

---

## CAD-04: Confirmar o celular

- **Persona:** P1 Ana
- **História:** Como pessoa que está se cadastrando, quero confirmar meu celular com um código, para provar que o número é meu.
- **Requisitos de origem:** FR-03, NFR-SEC-09, NFR-SEC-12

```gherkin
# language: pt
Funcionalidade: Confirmação do celular

  Cenário: Código correto
    Dado que informei o celular "+55 11 91234-5678"
    E um código de confirmação foi gerado
    Quando informo o código correto dentro da validade [definir no Functional Design]
    Então o celular fica confirmado
    E avanço para a tela de senha

  Cenário: Código errado
    Quando informo um código diferente do gerado
    Então vejo a mensagem "Código inválido"
    E o celular continua não confirmado

  Cenário: Código expirado
    Dado que a validade do código passou
    Quando informo o código
    Então vejo a mensagem de que o código expirou
    E posso pedir um novo código

  Cenário negativo: força bruta no código
    Quando erro o código mais vezes que o limite [definir no Functional Design]
    Então o código é invalidado
    E preciso pedir um novo código

  Cenário negativo: abuso de reenvio
    Quando peço novos códigos acima do limite de requisições [definir no Functional Design]
    Então o backend responde 429 em application/problem+json
```

**Critérios de workshop**

```gherkin
# language: pt
  Cenário: Código simulado no workshop
    Dado que o sinalizador de código simulado está ativo no ambiente de testes
    Quando peço o código
    Então nenhum SMS é enviado
    E o código fica disponível como fixo ou no log de desenvolvimento [definir no Functional Design]

  Cenário negativo: simulação em produção
    Dado que o ambiente está marcado como produção
    E o sinalizador de código simulado está ativo
    Quando o backend inicia
    Então o backend se recusa a iniciar e registra o motivo
```

- **Seção técnica**
  - **Código:** o código não aparece em log fora do modo simulado. Ele é guardado como hash e comparado em tempo constante.
  - **Rate limiting:** limite por número de celular e por origem (SECURITY-11).
- **SMART:** G

---

## CAD-05: Retomar ou recomeçar o cadastro antes da senha

- **Persona:** P1 Ana (situação: retomada)
- **História:** Como pessoa que saiu do cadastro antes de criar a senha, quero continuar de onde parei no mesmo aparelho ou recomeçar do zero quando eu quiser, para não perder o que já preenchi nem ficar presa a dados errados.
- **Requisitos de origem:** FR-13, NFR-SEC-01, NFR-SEC-10

```gherkin
# language: pt
Funcionalidade: Rascunho do cadastro

  Cenário: Retomar no mesmo aparelho
    Dado que preenchi dados pessoais e endereço e fechei o app
    E o rascunho não expirou
    Quando abro o app no mesmo aparelho
    Então vejo a opção de continuar o cadastro
    E ao continuar vou para a tela de celular com os dados já preenchidos

  Cenário: Recomeçar intencionalmente
    Dado que tenho um rascunho
    Quando toco em "Recomeçar cadastro" e confirmo
    Então o backend apaga o rascunho
    E o token do rascunho é apagado do aparelho
    E o cadastro começa do zero

  Cenário: Rascunho expirado
    Dado que meu rascunho passou do prazo de expiração [definir no Functional Design]
    Quando abro o app
    Então o cadastro começa do zero
    E o backend já apagou o rascunho

  Cenário negativo: outro aparelho
    Dado que comecei o cadastro em um aparelho
    Quando abro o app em outro aparelho
    Então não há rascunho para retomar

  Cenário negativo: rascunho de outra pessoa
    Quando o app envia um token de rascunho inválido ou de outro rascunho
    Então o backend responde 401 ou 404 sem revelar dados
```

- **Seção técnica**
  - **Token:** o token do rascunho fica no armazenamento seguro do aparelho e é guardado no backend como hash.
  - **Expiração:** a limpeza de rascunhos expirados roda no worker.
  - **LGPD:** o rascunho guarda dados pessoais sem conta, por isso a expiração e a limpeza são obrigatórias.
- **SMART:** M

---

# Épico CRED: Credenciais e aceites

## CRED-01: Criar senha

- **Persona:** P1 Ana
- **História:** Como pessoa que está se cadastrando, quero criar uma senha segura, para entrar depois com CPF e senha.
- **Requisitos de origem:** FR-04, NFR-SEC-10 (SECURITY-12)

```gherkin
# language: pt
Funcionalidade: Criação de senha

  Cenário: Senha válida
    Dado que estou na tela de senha
    Quando informo uma senha com 8 caracteres ou mais que não está em listas de senhas vazadas
    E confirmo a mesma senha
    Então avanço para a tela de aceites

  Cenário: Senha curta
    Quando informo uma senha com 7 caracteres
    Então vejo a mensagem de que a senha precisa ter pelo menos 8 caracteres

  Cenário: Senha vazada
    Quando informo uma senha que aparece em lista de senhas vazadas
    Então vejo a mensagem de que essa senha não é segura e preciso escolher outra

  Cenário: Confirmação diferente
    Quando a confirmação é diferente da senha
    Então vejo a mensagem "As senhas não conferem"
```

- **Seção técnica**
  - **Armazenamento:** a senha nunca é guardada pela aplicação, porque o Cognito cuida disso. Ela não aparece em log nem em mensagem de erro.
  - **Senhas vazadas:** o mecanismo de checagem (recurso do Cognito ou serviço externo) é definido no NFR Design.
- **SMART:** P

---

## CRED-02: Ler e aceitar os termos

- **Persona:** P1 Ana
- **História:** Como pessoa que está se cadastrando, quero ler e aceitar os Termos de uso e a Política de privacidade, para saber com o que estou concordando.
- **Requisitos de origem:** FR-05

```gherkin
# language: pt
Funcionalidade: Aceite dos termos

  Cenário: Exibir a versão vigente
    Dado que existem os Termos de uso versão "1.0.0" e a Política de privacidade versão "1.0.0"
    Quando abro a tela de aceites
    Então vejo o texto de cada documento e a versão exibida

  Cenário: Aceitar os dois documentos
    Quando aceito os Termos de uso e a Política de privacidade
    Então os dois aceites são registrados
    E avanço para a criação da conta

  Cenário: Aceitar só um documento
    Quando aceito só os Termos de uso
    Então não consigo avançar
    E vejo que a Política de privacidade também precisa ser aceita

  Cenário: Falha ao registrar o aceite
    Dado que o backend está indisponível
    Quando tento aceitar
    Então vejo "Não foi possível registrar o aceite. Tente novamente."
    E continuo na tela de aceites
```

- **Seção técnica**
  - **Textos:** são exemplos criados no workshop, servidos pelo backend com versão.
  - **App:** o app envia só o tipo e a versão do documento.
- **SMART:** M

---

## CRED-03: Guardar prova verificável do aceite

- **Persona:** P2 Marina
- **História:** Como analista de compliance, quero que cada aceite tenha versão, data e hora e hash do documento e do próprio registro, para provar em disputas e auditorias o que a pessoa aceitou.
- **Requisitos de origem:** FR-05, NFR-SEC-08 (SECURITY-13)

```gherkin
# language: pt
Funcionalidade: Prova do aceite

  Cenário: Registro completo
    Quando a pessoa aceita os Termos de uso versão "1.0.0"
    Então o registro guarda o tipo do documento, a versão "1.0.0", a data e hora em UTC, o hash SHA-256 do texto da versão "1.0.0" e o hash do próprio registro

  Cenário: Hash calculado pelo backend
    Dado que o app envia um hash junto com o aceite
    Quando o backend registra o aceite
    Então o backend ignora o hash enviado e calcula o seu a partir do texto que ele guarda

  Cenário: Versão inexistente
    Quando o app envia a versão "9.9.9"
    Então o backend responde 422 em application/problem+json
    E nenhum registro é gravado

  Cenário negativo: alteração do registro
    Dado que existe um registro de aceite
    Quando a aplicação tenta alterar ou apagar esse registro
    Então a operação é negada

  Cenário: Verificação da prova
    Dado um registro de aceite e o texto da versão aceita
    Quando recalculo o hash SHA-256 do texto e o hash do registro
    Então os dois coincidem com os valores gravados
```

- **Seção técnica**
  - **Imutabilidade:** os registros são só de inserção. A role da aplicação no banco não tem permissão de UPDATE nem DELETE nessa tabela (defesa em profundidade, SECURITY-11).
  - **Hash do registro:** os campos que entram no hash e a forma canônica de serialização são definidos no Functional Design.
  - **Candidatos a PBT:**
    - Determinismo: o mesmo texto gera sempre o mesmo hash.
    - Ida e volta: serializar o registro na forma canônica e ler de volta recupera os mesmos campos.
    - Sensibilidade: alterar qualquer campo do registro muda o hash do registro.
- **SMART:** M

---

## CRED-04: Criar a conta

- **Persona:** P1 Ana
- **História:** Como pessoa que criou a senha e aceitou os termos, quero que minha conta seja criada, para seguir para a validação de identidade e poder voltar depois com CPF e senha.
- **Requisitos de origem:** FR-06, FR-10, FR-13

```gherkin
# language: pt
Funcionalidade: Criação da conta

  Cenário: Conta criada
    Dado que informei dados, endereço, celular confirmado, senha e os dois aceites
    Quando a conta é criada
    Então existe uma conta com status "AGUARDANDO_VALIDACAO"
    E existe um usuário no Cognito para o meu CPF
    E a mudança de status fica no histórico com origem "cadastro"
    E sigo para a validação de identidade

  Cenário: Falha no Cognito
    Dado que o Cognito está indisponível
    Quando a conta seria criada
    Então nenhuma conta fica criada pela metade
    E vejo uma mensagem genérica para tentar de novo

  Cenário: Senha não fica no rascunho
    Dado que criei a senha e saí do app antes de aceitar os termos
    Quando retomo o rascunho
    Então volto para a tela de aceites
    E preciso informar a senha de novo, porque ela não é guardada no rascunho
```

- **Seção técnica**
  - **Consistência:** a criação no banco e no Cognito é consistente. A estratégia (compensação ou ordem das operações) é definida no Functional Design.
  - **Timeouts:** as chamadas ao Cognito têm timeout explícito (RESILIENCY-10).
- **SMART:** G

---

# Épico KYC: Validação de identidade

## KYC-01: Iniciar a validação de identidade

- **Persona:** P1 Ana
- **História:** Como pessoa com conta aguardando validação, quero iniciar a validação de identidade no app, para fazer a foto do documento e a selfie.
- **Requisitos de origem:** FR-07, NFR-SEC-10

```gherkin
# language: pt
Funcionalidade: Início da validação

  Cenário: Sessão criada
    Dado que minha conta está "AGUARDANDO_VALIDACAO"
    Quando toco em "Validar identidade"
    Então o backend cria uma sessão na Didit
    E o app recebe só o session_token
    E o backend guarda o identificador da sessão na minha conta

  Cenário: Didit indisponível
    Dado que a Didit não responde dentro do timeout
    Quando toco em "Validar identidade"
    Então vejo uma mensagem para tentar de novo mais tarde
    E minha conta continua "AGUARDANDO_VALIDACAO"

  Cenário negativo: conta de outra pessoa
    Quando peço uma sessão informando o identificador de outra conta
    Então o backend responde 403 e não cria sessão

  Cenário negativo: conta já aprovada
    Dado que minha conta está "APROVADA"
    Quando peço uma nova sessão
    Então o backend recusa
```

- **Seção técnica**
  - **API key:** a API key da Didit fica no Secrets Manager e nunca vai para o app.
  - **Proteção da chamada:** há timeout e circuit breaker para a Didit (RESILIENCY-10).
  - **Autorização:** a conta vem do token, não do corpo da requisição (prevenção de IDOR, SECURITY-08).
  - **Alarme:** P4 recebe alarme quando o circuit breaker abre.
- **SMART:** M

---

## KYC-02: Fazer a foto do documento e a selfie

- **Persona:** P1 Ana
- **História:** Como pessoa validando a identidade, quero fotografar meu documento e fazer a selfie pelo app, para provar quem sou sem sair do celular.
- **Requisitos de origem:** FR-07, NFR-PLT-02

```gherkin
# language: pt
Funcionalidade: Captura pelo SDK da Didit

  Cenário: Captura concluída
    Dado que recebi um session_token
    Quando concluo a foto do documento e a selfie no SDK
    Então o app avisa o backend que o fluxo do SDK terminou
    E vejo a tela de aguardando resultado

  Cenário: Pessoa cancela
    Quando cancelo o fluxo do SDK
    Então volto para a tela de validação
    E posso iniciar de novo

  Cenário: Permissão de câmera negada
    Quando nego a permissão de câmera
    Então vejo uma explicação de por que a câmera é necessária
    E um atalho para as configurações do aparelho

  Cenário: Falha do SDK
    Quando o SDK devolve erro
    Então vejo uma mensagem para tentar de novo

  Cenário negativo: resultado vindo do app
    Dado que o SDK devolveu "Approved" no app
    Quando o app avisa o backend
    Então o status da conta não muda por causa desse aviso
```

- **Seção técnica**
  - **Imagens:** ficam com a Didit. O app não guarda nem envia imagens ao backend (NFR-SEC-01).
  - **Aviso de conclusão:** o aviso de "SDK terminou" só marca o início do prazo da consulta periódica (KYC-04).
  - **Permissão:** `NSCameraUsageDescription` fica em `expo.ios.infoPlist`.
  - **NFC:** a decisão de ligar ou não fica pendente para o design.
- **SMART:** G

---

## KYC-03: Receber o resultado da Didit por webhook

- **Persona:** P1 Ana (beneficiária), P2 Marina (beneficiária)
- **História:** Como pessoa que fez a validação, quero que o resultado da Didit atualize minha conta, para saber se fui aprovada.
- **Requisitos de origem:** FR-08, FR-09, FR-10, NFR-SEC-09, NFR-SEC-11, NFR-SEC-12

```gherkin
# language: pt
Funcionalidade: Webhook da Didit

  Cenário: Webhook válido aprovado
    Dado que minha conta está "AGUARDANDO_VALIDACAO" com uma sessão da Didit
    Quando chega um webhook com assinatura X-Signature-V2 válida, X-Timestamp a menos de 300 segundos e decisão aprovada
    Então minha conta passa para "APROVADA"
    E o histórico registra origem "webhook", status anterior, status novo e data e hora

  Cenário: Webhook com decisão em análise
    Quando chega um webhook válido com decisão em análise
    Então minha conta passa para "EM_ANALISE"

  Cenário: Webhook com decisão negada
    Quando chega um webhook válido com decisão negada
    Então minha conta passa para "NEGADA"

  Cenário negativo: assinatura inválida
    Quando chega um webhook com assinatura que não confere
    Então o backend responde 401
    E nenhum status muda
    E o evento conta para o alarme de webhooks rejeitados

  Cenário negativo: repetição de webhook antigo
    Quando chega um webhook com X-Timestamp a mais de 300 segundos do relógio do servidor
    Então o backend rejeita
    E nenhum status muda

  Cenário: Mesmo evento duas vezes
    Dado que um webhook válido já foi processado
    Quando o mesmo evento chega de novo
    Então o backend responde sucesso
    E o histórico não ganha um registro duplicado

  Cenário: Sessão desconhecida
    Quando chega um webhook válido para uma sessão que não existe
    Então nenhum status muda e o evento é registrado
```

**Critérios de workshop**

```gherkin
# language: pt
  Esquema do Cenário: Decisão pelo último dígito do CPF
    Dado que o sinalizador de mock de KYC está ativo
    E meu CPF termina em <digito>
    Quando chega o webhook válido da minha sessão
    Então minha conta passa para "<status>"
    E o histórico registra origem "mock"

    Exemplos:
      | digito | status     |
      | 0      | APROVADA   |
      | 4      | APROVADA   |
      | 5      | NEGADA     |
      | 7      | NEGADA     |
      | 8      | EM_ANALISE |
      | 9      | EM_ANALISE |

  Cenário negativo: mock em produção
    Dado que o ambiente está marcado como produção
    E o sinalizador de mock de KYC está ativo
    Quando o backend inicia
    Então o backend se recusa a iniciar e registra o motivo
```

- **Seção técnica**
  - **Webhook:** é um endpoint público, mas autenticado por HMAC. A comparação da assinatura é feita em tempo constante.
  - **Rate limiting:** o endpoint tem rate limiting (SECURITY-11).
  - **Integridade:** a mudança de status é auditável com origem e valores anterior e novo (SECURITY-13).
  - **Alarme:** P4 recebe alarme para webhooks rejeitados (SECURITY-14).
  - **Candidatos a PBT:**
    - Idempotência: processar o mesmo evento duas vezes dá o mesmo estado que processar uma vez (PBT-04).
    - Mapa do mock: todo dígito de 0 a 9 leva a exatamente um resultado.
    - Máquina de estados: a sequência de eventos só produz transições permitidas (PBT-06).
- **SMART:** G

---

## KYC-04: Recuperar resultados de webhooks perdidos

- **Persona:** P1 Ana (beneficiária), P4 Paulo (técnica)
- **História:** Como pessoa que terminou a validação, quero que minha conta receba o resultado mesmo se o webhook se perder, para não ficar parada sem resposta.
- **Requisitos de origem:** FR-08, NFR-RES-06

```gherkin
# language: pt
Funcionalidade: Consulta periódica à Didit

  Cenário: Conta parada em produção
    Dado que estou em produção
    E minha conta terminou o SDK há mais de 10 minutos sem resultado
    Quando a rotina roda, a cada 5 minutos
    Então o backend consulta a Didit pela minha sessão
    E aplica o resultado como se fosse um webhook, com origem "consulta periódica"

  Cenário: Conta parada no ambiente de testes
    Dado que estou no ambiente de testes
    E minha conta terminou o SDK há mais de 30 segundos sem resultado
    Quando a rotina roda, a cada 30 segundos
    Então o backend consulta a Didit pela minha sessão

  Cenário: Webhook e consulta chegam juntos
    Dado que o webhook e a consulta trazem o mesmo resultado
    Quando os dois são processados
    Então o histórico tem uma única transição

  Cenário: Sem resultado depois de 24 horas
    Dado que minha conta está sem resultado há 24 horas
    Quando a rotina roda
    Então a rotina para de consultar essa conta
    E um alarme é gerado para investigação

  Cenário: Didit indisponível durante a consulta
    Quando a consulta à Didit falha ou passa do timeout
    Então a conta continua como estava
    E a próxima execução tenta de novo
```

- **Seção técnica**
  - **Configuração:** os intervalos e os limites ficam no SSM Parameter Store por ambiente.
  - **Execução única:** com 2 a 4 tasks rodando, a rotina não pode processar a mesma conta em paralelo. O mecanismo é definido no NFR Design.
  - **Proteção da chamada:** há timeout e circuit breaker (RESILIENCY-10).
- **SMART:** G

---

## KYC-05: Ver o status da minha conta

- **Persona:** P1 Ana
- **História:** Como pessoa que fez a validação, quero ver uma tela clara para cada status da conta, para saber o que está acontecendo e o que fazer.
- **Requisitos de origem:** FR-10, FR-12, NFR-SEC-06

```gherkin
# language: pt
Funcionalidade: Telas de status

  Esquema do Cenário: Tela por status
    Dado que minha conta está "<status>"
    Quando abro o app autenticada
    Então vejo a tela "<tela>"

    Exemplos:
      | status               | tela                                     |
      | AGUARDANDO_VALIDACAO | Validação de identidade                  |
      | EM_ANALISE           | Seu cadastro está em análise             |
      | APROVADA             | Boas-vindas                              |
      | NEGADA               | Não foi possível aprovar sua conta       |

  Cenário: Atualização ao abrir o app
    Dado que minha conta mudou de "EM_ANALISE" para "APROVADA" com o app fechado
    Quando abro o app
    Então vejo a tela de boas-vindas

  Cenário negativo: status de outra conta
    Quando peço o status informando o identificador de outra conta
    Então o backend responde 403 ou 404 sem revelar dados
```

- **Seção técnica**
  - **Autorização:** o status vem do backend, autenticado, e a conta vem do token (SECURITY-08).
- **SMART:** M

---

## KYC-06: Sair do estado "em análise"

- **Persona:** P1 Ana
- **História:** Como pessoa com conta em análise, quero que a conta receba o resultado final, para saber se fui aprovada ou negada.
- **Requisitos de origem:** FR-08, FR-09, FR-10

```gherkin
# language: pt
Funcionalidade: Saída de em análise

  Cenário: Decisão final pela Didit
    Dado que minha conta está "EM_ANALISE"
    Quando chega o resultado final da Didit, por webhook ou consulta periódica
    Então minha conta passa para "APROVADA" ou "NEGADA"
    E a mudança dispara o push (NOT-02)
```

**Critérios de workshop**

```gherkin
# language: pt
  Esquema do Cenário: Saída automática pelo mock
    Dado que o sinalizador de mock de KYC está ativo
    E minha conta está "EM_ANALISE"
    E meu CPF termina em <digito>
    Quando passa 1 minuto
    Então minha conta passa para "<status>"
    E o histórico registra origem "mock"

    Exemplos:
      | digito | status   |
      | 8      | APROVADA |
      | 9      | NEGADA   |
```

- **Seção técnica**
  - **Configuração:** o tempo de 1 minuto é configurável por ambiente.
  - **Candidato a PBT:** EM_ANALISE só pode ir para APROVADA ou NEGADA (máquina de estados).
- **SMART:** M

---

## KYC-07: Registrar o histórico de status

- **Persona:** P2 Marina
- **História:** Como analista de compliance, quero o histórico de toda mudança de status com origem e data e hora, para reconstruir em uma auditoria o que aconteceu com cada conta.
- **Requisitos de origem:** FR-10, NFR-SEC-08 (SECURITY-13)

```gherkin
# language: pt
Funcionalidade: Histórico de status

  Cenário: Toda transição registrada
    Quando a conta muda de status por cadastro, webhook, consulta periódica, mock ou nova tentativa
    Então o histórico guarda status anterior, status novo, origem, data e hora em UTC e o identificador do evento, quando houver

  Cenário negativo: alteração do histórico
    Quando a aplicação tenta alterar ou apagar um registro do histórico
    Então a operação é negada

  Cenário negativo: transição proibida
    Dado que a conta está "APROVADA"
    Quando chega um evento que levaria a conta para "EM_ANALISE"
    Então a transição é recusada
    E o evento é registrado para investigação
```

- **Seção técnica**
  - **Imutabilidade:** o histórico é só de inserção.
  - **Transições permitidas:** são definidas no Functional Design.
  - **Candidato a PBT:** em qualquer sequência de eventos, o histórico reproduz exatamente o status atual (PBT-06).
- **SMART:** M

---

## KYC-08: Tentar de novo depois de uma negação

- **Persona:** P1 Ana
- **História:** Como pessoa com conta negada, quero refazer a validação de identidade depois de um prazo, para ter outra chance sem refazer todo o cadastro.
- **Requisitos de origem:** FR-16, NFR-SEC-09

```gherkin
# language: pt
Funcionalidade: Nova tentativa

  Cenário: Antes do prazo
    Dado que minha conta foi negada há 2 meses
    Quando abro o app
    Então vejo a data a partir da qual posso tentar de novo
    E não consigo iniciar uma nova validação

  Cenário: Depois do prazo
    Dado que minha conta foi negada há 3 meses ou mais
    E fiz menos de 3 novas tentativas
    Quando inicio uma nova tentativa
    Então minha conta volta para "AGUARDANDO_VALIDACAO"
    E meus dados e aceites são mantidos
    E o histórico registra origem "nova tentativa"

  Cenário negativo: limite de tentativas
    Dado que já fiz 3 novas tentativas e fui negada de novo
    Quando abro o app
    Então vejo que a negação é definitiva e a orientação de procurar o atendimento
    E o backend recusa qualquer nova tentativa

  Cenário negativo: burlar o prazo pela API
    Dado que minha conta foi negada há 1 mês
    Quando chamo a API de nova tentativa diretamente
    Então o backend recusa
```

**Critérios de workshop**

```gherkin
# language: pt
  Cenário: Prazo curto no ambiente de testes
    Dado que estou no ambiente de testes com prazo de nova tentativa de 2 minutos
    E minha conta foi negada há 2 minutos
    Quando inicio uma nova tentativa
    Então minha conta volta para "AGUARDANDO_VALIDACAO"

  Cenário: Mesmo resultado com o mock
    Dado que o sinalizador de mock de KYC está ativo
    E meu CPF termina em 6
    Quando faço uma nova tentativa
    Então minha conta é negada de novo
```

- **Seção técnica**
  - **Regras no backend:** o prazo e o limite são verificados no backend. O prazo é configurável por ambiente.
  - **Candidatos a PBT:**
    - Invariante: o número de novas tentativas nunca passa de 3.
    - Fronteira: nenhuma tentativa é aceita antes do prazo.
- **SMART:** M

---

# Épico NOT: Notificação

## NOT-01: Permitir notificações

- **Persona:** P1 Ana
- **História:** Como pessoa que está se cadastrando, quero permitir notificações, para ser avisada quando minha conta tiver novidade.
- **Requisitos de origem:** FR-11

```gherkin
# language: pt
Funcionalidade: Registro do token de push

  Cenário: Permissão concedida
    Quando concedo a permissão de notificações
    Então o app registra no backend o token do Expo Push do aparelho, associado à minha conta

  Cenário: Permissão negada
    Quando nego a permissão
    Então o cadastro continua normalmente
    E vejo o resultado ao abrir o app

  Cenário: Token trocado
    Quando o token do aparelho muda
    Então o app atualiza o token no backend

  Cenário negativo: token para outra conta
    Quando o app tenta registrar um token informando outra conta
    Então o backend recusa
```

- **Seção técnica**
  - **Autorização:** a conta vem do token de acesso.
  - **Segredo:** o token de acesso do Expo, usado no envio, fica no Secrets Manager.
- **SMART:** P

---

## NOT-02: Receber aviso quando a análise terminar

- **Persona:** P1 Ana
- **História:** Como pessoa com conta em análise, quero receber uma notificação quando houver resultado, para não precisar ficar abrindo o app.
- **Requisitos de origem:** FR-11, NFR-RES-06, NFR-SEC-14

```gherkin
# language: pt
Funcionalidade: Push de resultado

  Cenário: Saída de em análise
    Dado que minha conta estava "EM_ANALISE" e tenho token de push registrado
    Quando minha conta passa para "APROVADA" ou "NEGADA"
    Então recebo um push com o texto "Há uma atualização no seu cadastro"
    E o push não contém nome, CPF nem o resultado

  Cenário: Tocar no push
    Quando toco no push
    Então o app abre e mostra a tela do status atual

  Cenário: Falha no Expo Push
    Dado que o Expo Push está indisponível
    Quando minha conta sai de "EM_ANALISE"
    Então o status continua correto
    E vejo o resultado quando abrir o app

  Cenário: Sem token registrado
    Dado que neguei notificações
    Quando minha conta sai de "EM_ANALISE"
    Então nenhum push é enviado e nada falha
```

- **Seção técnica**
  - **Degradação:** o envio tem timeout. A falha é registrada e não desfaz a mudança de status (RESILIENCY-10).
  - **Alarme:** P4 recebe alarme para taxa de falha de push [definir no NFR Design].
  - **LGPD:** o Expo Push é um fluxo internacional (NFR-SEC-14). Por isso, o texto não leva dados pessoais.
- **SMART:** M

---

# Épico AUT: Autenticação e acesso

## AUT-01: Entrar com CPF e senha

- **Persona:** P1 Ana
- **História:** Como pessoa com conta, quero entrar com CPF e senha, para acessar o app de acordo com o status da minha conta.
- **Requisitos de origem:** FR-12, NFR-SEC-06, NFR-SEC-11

```gherkin
# language: pt
Funcionalidade: Login

  Esquema do Cenário: Destino após o login
    Dado que minha conta está "<status>"
    Quando entro com CPF e senha corretos
    Então vou para "<destino>"

    Exemplos:
      | status               | destino                         |
      | APROVADA             | Tela inicial de boas-vindas     |
      | EM_ANALISE           | Tela de em análise              |
      | NEGADA               | Tela de negada                  |
      | AGUARDANDO_VALIDACAO | Retomada do cadastro (AUT-04)   |

  Cenário negativo: senha errada
    Quando entro com CPF correto e senha errada
    Então vejo "CPF ou senha inválidos"

  Cenário negativo: CPF sem conta
    Quando entro com um CPF válido que não tem conta
    Então vejo a mesma mensagem "CPF ou senha inválidos"
    E o tempo de resposta não revela se o CPF existe

  Cenário negativo: acesso à tela inicial sem aprovação
    Dado que minha conta está "EM_ANALISE"
    Quando chamo diretamente a API da tela inicial
    Então o backend recusa
```

- **Seção técnica**
  - **Fluxo:** o backend recebe CPF e senha e autentica no Cognito. A senha não aparece em log.
  - **Rate limiting:** o login tem rate limiting (SECURITY-11).
  - **Alarme:** P4 recebe alarme para falhas repetidas de autenticação (SECURITY-14).
- **SMART:** G

---

## AUT-02: Manter a sessão

- **Persona:** P1 Ana
- **História:** Como pessoa que entrou no app, quero continuar conectada por um tempo sem digitar a senha toda hora, com meus tokens protegidos.
- **Requisitos de origem:** FR-12, NFR-SEC-06, NFR-SEC-10

```gherkin
# language: pt
Funcionalidade: Sessão

  Cenário: Renovação silenciosa
    Dado que entrei há 20 minutos
    Quando uso o app
    Então o access token, que dura 15 minutos, é renovado pelo refresh token sem pedir a senha
    E um novo refresh token substitui o anterior

  Cenário: Refresh token vencido
    Dado que entrei há mais de 7 dias
    Quando abro o app
    Então preciso entrar de novo com CPF e senha

  Cenário negativo: refresh token reutilizado
    Quando um refresh token já substituído é usado de novo
    Então a renovação é recusada

  Cenário negativo: token inválido
    Quando chamo a API com um access token expirado, de outro emissor ou com assinatura inválida
    Então o backend responde 401
```

- **Seção técnica**
  - **Armazenamento:** os tokens ficam em armazenamento seguro do aparelho (OWASP MASVS), nunca em armazenamento comum.
  - **Validação:** o backend valida assinatura, expiração, emissor e audiência em toda requisição (SECURITY-08).
  - **Renovação do refresh token:** o mecanismo (recurso do Cognito) é confirmado no NFR Design.
- **SMART:** M

---

## AUT-03: Sair do app

- **Persona:** P1 Ana
- **História:** Como pessoa conectada, quero sair do app, para que ninguém use minha sessão no aparelho.
- **Requisitos de origem:** FR-12

```gherkin
# language: pt
Funcionalidade: Logout

  Cenário: Sair
    Quando toco em "Sair"
    Então o refresh token é revogado no Cognito
    E os tokens são apagados do aparelho
    E vejo a tela de login

  Cenário negativo: uso depois do logout
    Dado que saí do app
    Quando alguém tenta usar o refresh token antigo
    Então a renovação é recusada
```

- **SMART:** P

---

## AUT-04: Retomar o cadastro

- **Persona:** P1 Ana (situação: retomada)
- **História:** Como pessoa que saiu depois de criar a senha, quero entrar com CPF e senha e continuar de onde parei, para não refazer o cadastro.
- **Requisitos de origem:** FR-13

```gherkin
# language: pt
Funcionalidade: Retomada

  Cenário: Voltar antes de iniciar a validação
    Dado que criei a conta e saí antes de iniciar a validação de identidade
    Quando entro com CPF e senha
    Então vou direto para a tela de validação de identidade

  Cenário: Validação interrompida
    Dado que saí no meio do fluxo do SDK
    Quando entro com CPF e senha
    Então a validação de identidade recomeça do início com uma nova sessão da Didit

  Cenário: Dados mantidos
    Quando retomo o cadastro
    Então meus dados, endereço, celular confirmado e aceites continuam registrados
    E nenhum deles é pedido de novo
```

- **SMART:** M

---

## AUT-05: Bloqueio progressivo após senhas erradas

- **Persona:** P1 Ana (situação: bloqueada)
- **História:** Como pessoa com conta, quero que o login do meu CPF seja bloqueado por um tempo depois de várias senhas erradas, para que ninguém descubra minha senha por tentativa.
- **Requisitos de origem:** FR-14, NFR-SEC-09, NFR-SEC-11

```gherkin
# language: pt
Funcionalidade: Bloqueio progressivo

  Esquema do Cenário: Duração por nível
    Dado que o login do meu CPF está no nível de bloqueio <nivel>
    Quando erro a senha 3 vezes seguidas
    Então o login fica bloqueado por <duracao>

    Exemplos:
      | nivel | duracao    |
      | 1     | 15 minutos |
      | 2     | 30 minutos |
      | 3     | 1 hora     |
      | 4     | 2 horas    |
      | 5     | 4 horas    |
      | 6     | 8 horas    |
      | 7     | 16 horas   |
      | 8     | 24 horas   |
      | 9     | 24 horas   |

  Cenário: Desbloqueio automático
    Dado que o login está bloqueado por 15 minutos
    Quando os 15 minutos passam
    Então posso tentar de novo sem ação de ninguém

  Cenário: Durante o bloqueio
    Dado que o login está bloqueado
    Quando tento entrar, mesmo com a senha correta
    Então vejo a hora a partir da qual posso tentar de novo
    E a tentativa não é enviada ao Cognito

  Cenário: Reset após login bem-sucedido
    Dado que errei a senha 2 vezes e estou no nível 3
    Quando entro com a senha correta
    Então o contador de erros e o nível voltam a zero

  Cenário negativo: CPF sem conta
    Quando alguém erra 3 vezes com um CPF válido que não tem conta
    Então a resposta é igual à de um CPF com conta
    E não revela se o CPF existe

  Cenário negativo: bloqueio proposital de terceiro
    Dado que alguém erra a senha do meu CPF de propósito
    Quando o bloqueio acontece
    Então minha sessão já aberta no meu aparelho continua válida
    E o bloqueio dura no máximo 24 horas e acaba sozinho
```

- **Seção técnica**
  - **Estado do bloqueio:** o contador e o nível ficam no backend, por CPF, e sobrevivem a reinícios das tasks.
  - **Concorrência:** com 2 a 4 tasks, as tentativas paralelas são contadas corretamente. O mecanismo é definido no NFR Design.
  - **Alarme:** P4 recebe alarme para muitos bloqueios em pouco tempo (SECURITY-14).
  - **Candidatos a PBT:**
    - A duração nunca diminui com o nível.
    - A duração nunca passa de 24 horas.
    - A duração do nível n+1 é o dobro da do nível n até o teto.
    - O reset sempre volta ao estado inicial (PBT-03, PBT-06).
- **SMART:** G

---

## AUT-06: Ver a tela inicial

- **Persona:** P1 Ana (situação: primeiro acesso)
- **História:** Como pessoa com conta aprovada, quero ver a tela inicial de boas-vindas, para saber que minha conta está pronta.
- **Requisitos de origem:** FR-15, FR-12

```gherkin
# language: pt
Funcionalidade: Tela inicial

  Cenário: Conta aprovada
    Dado que minha conta está "APROVADA"
    Quando entro no app
    Então vejo a tela de boas-vindas com meu primeiro nome

  Cenário negativo: conta não aprovada
    Dado que minha conta não está "APROVADA"
    Quando tento abrir a tela inicial por um link direto
    Então sou levada para a tela do meu status
```

- **Seção técnica:** a tela não mostra dados bancários, porque não há saldo nem extrato no escopo.
- **SMART:** P

---

# Rastreabilidade

## Requisito para história

| Requisito | Histórias |
|---|---|
| FR-01 Dados pessoais | CAD-01, CAD-02 |
| FR-02 Endereço | CAD-03 |
| FR-03 Celular | CAD-04 |
| FR-04 Senha | CRED-01 |
| FR-05 Aceites | CRED-02, CRED-03 |
| FR-06 Criação da conta | CRED-04 |
| FR-07 Validação de identidade | KYC-01, KYC-02 |
| FR-08 Resultado da Didit | KYC-03, KYC-04, KYC-06 |
| FR-09 Mock de KYC | KYC-03, KYC-06, KYC-08 (critérios de workshop) |
| FR-10 Status e histórico | KYC-03, KYC-05, KYC-06, KYC-07, CRED-04 |
| FR-11 Push | NOT-01, NOT-02 |
| FR-12 Login e sessão | AUT-01, AUT-02, AUT-03, KYC-05, AUT-06 |
| FR-13 Retomada | CAD-05, AUT-04, CRED-04 |
| FR-14 Bloqueio progressivo | AUT-05 |
| FR-15 Tela inicial | AUT-06 |
| FR-16 Nova tentativa | KYC-08 |

Todos os requisitos de FR-01 a FR-16 têm pelo menos uma história.

## Critérios de sucesso do `vision.md`

| Critério | Histórias que formam o teste e2e |
|---|---|
| Fluxo completo, aprovado e negado | CAD-01 a CAD-05, CRED-01 a CRED-04, KYC-01 a KYC-03, KYC-05, AUT-06 |
| Resultado da Didit refletido em 100% dos testes | KYC-03, KYC-04, KYC-06 |
| 100% dos aceites com versão, data e hora e hash | CRED-03 |
| Login conforme o status | AUT-01, AUT-06 |

---

# Verificação INVEST

| Critério | Verificação |
|---|---|
| Independente | Cada história pode ser testada sozinha com dados preparados, por exemplo uma conta já criada com status definido. As dependências de fluxo (CRED-04 antes de KYC-01) estão explícitas nos cenários "Dado". |
| Negociável | Os valores não definidos aparecem como `[definir no Functional Design]`, sem fixar a solução. |
| Valiosa | Cada história entrega algo para uma persona e aponta o requisito de origem. |
| Estimável | Cada história tem tamanho P, M ou G. |
| Pequena | Nenhuma história passa de meio dia (4 h) de uma pessoa. |
| Testável | Todos os critérios estão em Gherkin, com valores concretos. |

## Estimativa total

### Como as estimativas foram feitas

As estimativas são preliminares. Elas refletem um julgamento de complexidade relativa feito pelo AI-DLC e não vêm de dados: não há velocidade do time nem histórico da Luby.

**Faixas de tamanho**

| Tamanho | Teto | Critério |
|---|---|---|
| P | 1 h | Uma tela ou um endpoint simples, sem integração externa |
| M | 2 h | Várias regras ou estados, ou uma integração simples |
| G | 4 h | Integração externa com tratamento de falha, segurança sensível ou concorrência entre tasks |

- **Horas:** são a soma dos tetos de cada faixa, portanto um limite superior.
- **Premissa:** uma pessoa faz cada item inteiro (app, backend e testes unitários e de integração).
- **Calibração:** recomendada com o time antes do workshop, por exemplo com planning poker em duas ou três histórias de referência.

### Histórias

| Tamanho | Quantidade | Horas máximas |
|---|---|---|
| P (até 1 h) | 6 (CAD-02, CAD-03, CRED-01, NOT-01, AUT-03, AUT-06) | 6 h |
| M (até 2 h) | 12 (CAD-01, CAD-05, CRED-02, CRED-03, KYC-01, KYC-05, KYC-06, KYC-07, KYC-08, NOT-02, AUT-02, AUT-04) | 24 h |
| G (até 4 h) | 7 (CAD-04, CRED-04, KYC-02, KYC-03, KYC-04, AUT-01, AUT-05) | 28 h |
| **Subtotal** | **25 histórias** | **até 58 h** |

### Itens técnicos sem história

Esses itens não são histórias de usuário, mas são necessários para as histórias funcionarem e para o teste e2e. Eles seguem as mesmas faixas e foram quebrados para que nenhum passe de 4 h.

**Setup dos projetos**

| ID | Item | Tamanho | Horas |
|---|---|---|---|
| SET-01 | Backend: Express, TypeScript 6.0 e Node 26, ESLint e Prettier, Jest, ts-jest e fast-check, logger estruturado com ID de correlação, tratador global de erros e health checks simples e profundo | G | 4 h |
| SET-02 | App: Expo SDK 58, Expo Router, dev client, plugin da Didit, armazenamento seguro de tokens, Jest e React Native Testing Library (parte validada no spike) | M | 2 h |
| SET-03 | Banco: ferramenta de migrações e schema inicial (contas, aceites, histórico, bloqueio), migrações compatíveis com a versão anterior | M | 2 h |

**Infraestrutura em Terraform**

| ID | Item | Tamanho | Horas |
|---|---|---|---|
| INF-01 | Backend do state (S3 com lock), providers e estrutura de módulos | P | 1 h |
| INF-02 | VPC em 2 zonas com subnets públicas e privadas, NAT, security groups negando por padrão e VPC endpoints | G | 4 h |
| INF-03 | RDS PostgreSQL Multi-AZ com criptografia, TLS obrigatório, backups de 7 dias e credencial no Secrets Manager | G | 4 h |
| INF-04 | ECR e ECS Fargate (cluster, serviço, task definition), auto scaling de 2 a 4 tasks e roles IAM de privilégio mínimo | G | 4 h |
| INF-05 | ALB com HTTPS e access logs, dois target groups, listener de produção e de teste, e deploy blue/green nativo do ECS com bake time | G | 4 h |
| INF-06 | Cognito: user pool e app client, tokens de 15 min e 7 dias, renovação do refresh token | M | 2 h |
| INF-07 | Observabilidade: log groups com 90 dias, métricas, dashboard, alarmes (autenticação, webhook rejeitado, circuit breaker, backup, push) e envio para o processo de incidentes | G | 4 h |
| INF-08 | Parâmetros no SSM e segredos no Secrets Manager (API key e segredo de webhook da Didit, token do Expo) | P | 1 h |

**CI/CD (GitHub Actions)**

| ID | Item | Tamanho | Horas |
|---|---|---|---|
| CI-01 | Pipeline de PR com lint, typecheck, testes com cobertura de 80% e PBT com seed registrada, `terraform fmt` e `validate`, scan de dependências e SBOM | G | 4 h |
| CI-02 | Pipeline de deploy: imagem Docker com versão fixa, push no ECR com role OIDC (sem chave fixa), `terraform plan` e `apply` com aprovação, e deploy blue/green | G | 4 h |
| CI-03 | Proteção de branch, aprovação obrigatória em PR e modelo de registro de mudança com nota de rollback | P | 1 h |

**Teste e2e no sandbox da Didit**

| ID | Item | Tamanho | Horas |
|---|---|---|---|
| E2E-01 | Configurar o sandbox: workflow, URL e segredo do webhook, API key no Secrets Manager | P | 1 h |
| E2E-02 | Executar o fluxo completo em aparelho físico nos caminhos aprovado e negado, com checagem automática no backend (status, histórico, aceites) | G | 4 h |
| E2E-03 | Medir o tempo de cadastro, do primeiro dado até a resposta (critério TBD do `vision.md`) | P | 1 h |

**Ambiente de build Android**

| ID | Item | Tamanho | Horas |
|---|---|---|---|
| AND-01 | Instalar o JDK 17 (ou configurar o EAS Build), gerar o dev client Android e validar o módulo da Didit em emulador ou aparelho | M | 2 h |

| Grupo | Horas máximas |
|---|---|
| Setup dos projetos | 8 h |
| Infraestrutura em Terraform | 24 h |
| CI/CD | 9 h |
| Teste e2e | 6 h |
| Build Android | 2 h |
| **Subtotal técnico** | **até 49 h** |

### Total e capacidade

| | Horas máximas |
|---|---|
| Histórias | 58 h |
| Itens técnicos | 49 h |
| **Total** | **até 107 h** |
| Capacidade do workshop (4 pessoas, 2 dias, cerca de 8 h por dia) | cerca de 64 h |
| **Diferença** | **até 43 h acima da capacidade** |

O escopo atual não cabe nos 2 dias do workshop, mesmo que as estimativas fiquem abaixo do teto. A decisão sobre o que fazer fica para o Workflow Planning. Algumas opções:
- preparar parte da infraestrutura e do setup antes do workshop
- reduzir o escopo
- ampliar a duração ou o time

### Dependências que afetam o cronograma

- **Domínio e certificado:** o HTTPS do ALB precisa de um domínio e de um certificado no ACM. A Didit também exige uma URL pública HTTPS para o webhook. Ainda não foi definido qual domínio usar.
- **Aparelho físico:** a prova de vida precisa de câmera real, porque o simulador iOS não tem câmera. No iOS, instalar em aparelho exige assinatura com uma conta Apple Developer. No Android, basta um aparelho com depuração USB.
- **Conta Didit:** o sandbox, a API key e o workflow são pré-requisitos do `vision.md`.
