# Instruções dos testes de desempenho
**Situação:** não executados. As metas valem para o ambiente na AWS (Cognito, RDS Multi-AZ e 2 a 4 tasks), que depende da U1b. Medir contra a API local mede o mock de identidade (scrypt) e o PostgreSQL do Docker, não os números reais.
## Metas (NFR)
| Rota | Meta |
|---|---|
| Base da U1 | p95 abaixo de 500 ms e p99 abaixo de 2 s |
| `GET /v1/accounts/me` | p95 abaixo de 300 ms (o app chama a cada 5 s na espera) |
| `POST /v1/webhooks/didit` | p95 abaixo de 1 s |
| `POST /v1/kyc/sessions` | p95 abaixo de 4 s (inclui a Didit) |
| `POST /v1/auth/sessions` (login) | p95 abaixo de 2 s |
| `POST /v1/auth/sessions/refresh` e `DELETE /v1/auth/sessions/current` | p95 abaixo de 1 s |
| `GET /v1/home` | p95 abaixo de 300 ms |
| Reserva da tentativa de login (transação) | p95 abaixo de 50 ms |
| `KycReconciliationJob` com 50 sessões | abaixo de 60 s |
| Volume | 50 pessoas esperando o resultado ao mesmo tempo (cerca de 10 req/s de polling) e pico de 20 logins por segundo, com 2 a 4 tasks |
| Taxa de erro | abaixo de 0,1% (excluindo `429` e `LOGIN_LOCKED` esperados) |
## Preparar
1. Ambiente de teste na AWS com a mesma configuração de produção (U1b). Relaxar só os limites por IP, porque a carga sai de poucos IPs:
   `RATE_LIMIT_LOGIN_PER_IP_MINUTE`, `RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR`, `RATE_LIMIT_REFRESH_PER_IP_MINUTE` e `RATE_LIMIT_ACCOUNT_READ_PER_ACCOUNT_MINUTE`.
2. Usar `LOGIN_FAILURE_MIN_MS` de produção (600) para os cenários com senha errada, porque o piso conta na latência.
3. Criar 200 contas de teste com a API de cadastro e, para o login, usar uma senha por conta (o mock da Didit com `ADAPTER_KYC=mock` leva as contas aos resultados). Não use dados reais.
4. Ferramenta sugerida: k6 (`brew install k6`), rodando de uma máquina na mesma região.
## Script de exemplo (k6)
```javascript
import http from 'k6/http';
import { check, sleep } from 'k6';
const BASE = __ENV.API_URL;          // por exemplo, https://dxxxx.cloudfront.net
const CPFS = JSON.parse(open('./cpfs.json'));   // [{ "cpf": "...", "password": "..." }]
export const options = {
  scenarios: {
    login: { executor: 'constant-arrival-rate', rate: 20, timeUnit: '1s', duration: '5m', preAllocatedVUs: 50, exec: 'login' },
    polling: { executor: 'constant-vus', vus: 50, duration: '5m', exec: 'polling' },
  },
  thresholds: {
    'http_req_duration{name:login}': ['p(95)<2000'],
    'http_req_duration{name:me}': ['p(95)<300'],
    'http_req_failed{expected_response:true}': ['rate<0.001'],
  },
};
function signIn(user) {
  const res = http.post(`${BASE}/v1/auth/sessions`, JSON.stringify(user), { headers: { 'content-type': 'application/json' }, tags: { name: 'login' } });
  check(res, { 'login 200': (r) => r.status === 200 });
  return res.status === 200 ? res.json() : null;
}
export function login() { signIn(CPFS[Math.floor(Math.random() * CPFS.length)]); }
export function polling() {
  const tokens = signIn(CPFS[__VU % CPFS.length]);
  if (!tokens) return;
  for (let i = 0; i < 60; i += 1) {
    const res = http.get(`${BASE}/v1/accounts/me`, { headers: { authorization: `Bearer ${tokens.accessToken}` }, tags: { name: 'me' } });
    check(res, { 'me 200': (r) => r.status === 200 });
    sleep(5);
  }
}
```
## Cenários
1. **Carga normal:** 20 logins por segundo e 50 pessoas consultando `GET /v1/accounts/me` a cada 5 s, por 5 minutos. Esperado: metas da tabela, sem `5xx`.
2. **Estresse:** subir o login de 20 para 100 por segundo, em degraus de 2 minutos, até a primeira violação de meta. Registrar o ponto de quebra e o gargalo (CPU da task, pool de conexões ou Cognito).
3. **Bloqueio sob concorrência:** 200 tentativas simultâneas com senha errada contra 20 CPFs. Esperado: nenhum CPF passa de 3 chamadas ao Cognito por janela (conferir a métrica do Cognito) e a transação de reserva fica abaixo de 50 ms.
4. **Webhook:** 10 eventos por segundo assinados por 5 minutos. Esperado: p95 abaixo de 1 s e nenhum evento duplicado na tabela `kyc_processed_events`.
5. **Consulta periódica:** 50 sessões com resultado pendente. Esperado: execução abaixo de 60 s.
## Analisar
- Compare cada percentil com a meta e registre o resultado em `build-and-test-summary.md`.
- Gargalos comuns: pool de conexões (U1), Cognito limitando (`TooManyRequestsException`), `scrypt` do mock (só local).
- Se uma meta falhar, otimize a consulta ou a configuração e rode de novo só o cenário afetado.
