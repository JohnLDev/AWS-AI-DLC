# Esclarecimentos do Functional Design: U3 KYC e notificação

Li as 16 respostas de `u3-kyc-functional-design-plan.md`. Todas ficaram claras e sem contradição entre si. Três delas deixaram pontos de execução em aberto, e eu não vou supor a resposta.

**Respostas adotadas como estão:** 1 A, 2 A, 3 A, 4 A, 5 A, 6 A, 7 A, 8 A, 9 A, 10 A, 11 B, 12 B, 13 A, 14 B, 15 A e 16 A.

## Ponto 1: credenciais da Didit (resposta 3: "tenho as credenciais e preciso configurá-las de forma segura")

Hoje o repositório já ignora arquivos `.env` (no Git e na imagem Docker), mas não há varredura de segredos no pipeline, e as variáveis da Didit ainda não existem.

**Aviso:** não cole a API key nem o segredo do webhook no chat nem em arquivos versionados. Se algum deles já apareceu em algum lugar além do seu cofre, gere um novo no console da Didit.

## Question 1
Como as credenciais da Didit (API key, segredo do webhook e `workflow_id`) são configuradas?

A) Você mesmo preenche `services/backend/.env`, que o Git e o Docker ignoram. O `.env.example` ganha só os nomes (`DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET` e `DIDIT_WORKFLOW_ID`), vazios. Regras no código:
- A API não inicia com `ADAPTER_KYC=real` sem as três, nem com o segredo do webhook abaixo de 32 caracteres (falha fechada).
- O logger oculta esses campos, e nenhuma delas vai para o app (nada de `EXPO_PUBLIC_`).
- Na AWS (U1b): a API key e o segredo do webhook ficam no Secrets Manager, e o `workflow_id` no SSM.
- O pipeline ganha uma varredura de segredos (Gitleaks, fixada por SHA), que barra um push com chave colada por engano.

B) Igual à A, sem a varredura de segredos agora. Ela entra com a U1b.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. O custo é um passo de pipeline, e ele protege justamente contra o erro mais comum com chaves.

[Answer]: B (resposta no chat: "1. B")

## Ponto 2: como testar com a Didit real antes da U1b (resposta 11: "B, já tenho as credenciais")

A opção B falava em "túnel ou só a consulta periódica". Os dois têm riscos diferentes. O simulador e o emulador não têm câmera, então a validação real do SDK (documento e selfie) só roda em aparelho físico. Esse aparelho fala com a API local pelo IP da rede (`EXPO_PUBLIC_API_URL`).

## Question 2
Como a Didit real é exercitada durante a U3?

A) **Sem URL pública.** O resultado real chega só pela consulta periódica (chamada de saída, que usa só a API key), com intervalo de 30 s no ambiente de testes. O webhook é verificado por testes automáticos com assinaturas geradas pelo algoritmo documentado e com um segredo falso. No fim da U3, faço uma validação manual no aparelho físico, se houver um, usando a rede local. O webhook real fica para o Build and Test, com a URL pública da U1b.

B) **Túnel temporário** (por exemplo, Cloudflare Tunnel) só nos testes manuais, para a Didit chamar o webhook local. O túnel expõe a API local à internet enquanto estiver aberto, então o código ganha uma opção que deixa passar só `POST /v1/webhooks/didit`, e o túnel nunca fica ligado sem você.

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. Evita expor a máquina e cobre o mesmo resultado: o caminho do webhook tem teste automático, e o caminho real de consulta roda de verdade.

[Answer]: A (resposta no chat: "2. A")

## Ponto 3: token de push (resposta 12 "B, um por conta" e resposta 14 "B, pedir antes do SDK")

As duas respostas deixam três regras sem definição.

## Question 3
Quais regras valem para o token de push?

A) Adoto o conjunto abaixo:
- Cada conta tem um token. Registrar um token novo substitui o anterior.
- Um token pertence a uma conta só. Se outra conta registrar o mesmo token (aparelho compartilhado), ele sai da conta antiga e vai para a nova.
- O app registra o token na tela `kyc/start`, depois da permissão. Também registra de novo em toda abertura autenticada com a permissão concedida, e quando o sistema avisa que o token mudou (NOT-01, "Token trocado").
- Se a pessoa negar a permissão, o app não insiste: segue para o SDK, e o resultado aparece na abertura do app.
- O logout (U4) apagará o token do aparelho.

B) Igual à A, mas o logout não apaga o token, e a conta continua recebendo avisos no aparelho depois de sair

X) Other (please describe after [Answer]: tag below)

**Recomendação:** A. A conta de uma pessoa não deve avisar no aparelho de quem entrou depois dela.

[Answer]: A (resposta no chat: "3. a")
