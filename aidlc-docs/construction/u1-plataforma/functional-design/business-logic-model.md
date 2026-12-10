# Modelo de lógica: U1 Plataforma

## F1. Inicialização (API e worker)

```
1. Ler APP_ENV.
   - Ausente ou fora de {local, workshop}: registrar o motivo e encerrar (R1.2).
2. Carregar a configuração (SSM, Secrets Manager ou .env no local).
   - Se falhar, encerrar. Não existe valor padrão para segredo.
3. Validar os mocks contra o ambiente (R1.3).
   - Mock ligado em ambiente não permitido: registrar o motivo e encerrar.
4. Montar os adapters conforme a configuração (mock, Didit, Cognito, Expo).
5. Abrir o pool do PostgreSQL com TLS.
6. Registrar em log o ambiente, os mocks ligados e a versão da aplicação, sem segredos (R1.5).
7. API: subir o Express e expor /health assim que o passo 6 terminar.
   Worker: iniciar o agendador das rotinas.
```

## F2. Requisição HTTP (API)

```
1. Correlação: reaproveitar o ID recebido (se for UUID válido) ou gerar um novo (R3.1).
2. Limite de tamanho do corpo, antes do parse.
3. Rate limiting da rota, quando houver.
4. Autenticação da rota (JWT, token do rascunho ou HMAC). As rotas são fechadas por padrão (SECURITY-08).
5. Validação do schema (zod).
   - Se falhar: 400 VALIDATION_FAILED com a lista de campos (R2.5).
6. Caso de uso do módulo.
7. Resposta de sucesso, ou erro de domínio mapeado para ApiProblem com code estável.
8. Tratador global: qualquer exceção não tratada vira 500 INTERNAL_ERROR, e o detalhe vai só para o log (R2.4).
9. Log da requisição: rota, status, duração e ID de correlação, sem corpo e sem dados pessoais.
```

## F3. Entrega do outbox (worker)

```
Repete continuamente:
1. Buscar um lote de eventos PENDENTE com nextAttemptAt menor ou igual a agora, travando cada evento (R5.6).
2. Para cada evento:
   a. Chamar o consumidor do tipo (por exemplo, notification.handleAccountStatusChanged).
   b. Sucesso: marcar ENTREGUE com deliveredAt.
   c. Falha:
      - attempts + 1
      - abaixo do limite: nextAttemptAt = agora + backoff(attempts)
      - no limite: marcar FALHOU e gerar alarme
3. Registrar métricas de eventos entregues, falhos e pendentes, e da idade do evento mais antigo.
```

## F4. Rotina agendada (worker)

```
A cada intervalo da rotina:
1. Tentar pegar a trava da rotina (R6.1).
   - Sem a trava: registrar PULADA_SEM_TRAVA e sair (R6.2).
2. Executar a rotina, com timeout total [valor no NFR Design].
3. Registrar o JobRun (R6.4) e liberar a trava.
4. Se a rotina falhar, registrar FALHOU. A próxima execução tenta de novo.
```

## F5. Validação de CPF

```
1. Remover pontos, hífen e espaços.
2. Verificar se sobraram exatamente 11 dígitos.
3. Rejeitar se todos os dígitos forem iguais.
4. Calcular o 1º dígito verificador sobre os 9 primeiros dígitos (pesos 10 a 2) e comparar.
5. Calcular o 2º dígito verificador sobre os 10 primeiros dígitos (pesos 11 a 2) e comparar.
6. Devolver o CPF canônico ou o erro (INVALID_FORMAT, ALL_SAME_DIGITS, INVALID_CHECK_DIGIT).
```

## F6. Cálculo de idade

```
1. hoje = data atual em America/Sao_Paulo.
2. aniversario18 = nascimento + 18 anos (29 de fevereiro vira 1º de março em ano não bissexto, ver R8.4).
3. É adulto se aniversario18 for menor ou igual a hoje.
```

## F7. Cliente HTTP do app

```
request(chamada):
1. Enviar com o access token atual.
2. Se a resposta for 401 e a chamada não for de login ou de renovação:
   a. Se já existe renovação em andamento, esperar por ela.
   b. Senão, iniciar a renovação (uma só por vez).
   c. Renovação ok: salvar os tokens novos e repetir a chamada uma vez.
   d. Renovação falhou: apagar os tokens e ir para o login.
3. Se a resposta for application/problem+json, converter para ApiProblem e tratar pelo code.
```
