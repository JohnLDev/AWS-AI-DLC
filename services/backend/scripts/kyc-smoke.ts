import { randomUUID } from 'node:crypto';
import { diditBaseUrlProblem } from '../src/platform/config/kyc';
import { maskTail } from '../src/platform/observability/mask';
import { DiditKycProvider } from '../src/modules/kyc/adapters/external/didit-provider';
import { ProviderAuthError } from '../src/modules/kyc/domain/provider-errors';

/**
 * Teste de fumaça contra o sandbox da Didit (R-SMK): cria uma sessão, lê a decisão e imprime só o status.
 * Não imprime a chave, o token da sessão nem o `session_id` inteiro. Só roda com autorização explícita de quem
 * operar, porque a criação de sessão pode gastar crédito da conta Didit.
 */
async function main(): Promise<void> {
  const apiKey = process.env.DIDIT_API_KEY;
  const workflowId = process.env.DIDIT_WORKFLOW_ID;
  const baseUrl = (process.env.DIDIT_BASE_URL ?? 'https://verification.didit.me').replace(/\/+$/, '');
  const missing = [!apiKey && 'DIDIT_API_KEY', !workflowId && 'DIDIT_WORKFLOW_ID'].filter(Boolean);
  if (!apiKey || !workflowId) {
    console.error(JSON.stringify({ result: 'NOT_CONFIGURED', missing }));
    process.exit(2);
  }
  const problem = diditBaseUrlProblem(baseUrl, process.env.APP_ENV ?? 'local');
  if (problem) {
    console.error(JSON.stringify({ result: 'INVALID_CONFIG', problem }));
    process.exit(2);
  }
  const provider = new DiditKycProvider({ baseUrl, apiKey, workflowId });
  const session = await provider.createSession({ accountId: randomUUID() });
  const decision = await provider.getDecision({
    providerSessionId: session.providerSessionId,
    sdkFinished: false,
  });
  console.log(
    JSON.stringify({
      result: 'OK',
      session: maskTail(session.providerSessionId),
      sessionTokenReceived: session.sessionToken.length > 0,
      status: decision.providerStatus,
      outcome: decision.outcome.kind,
    }),
  );
}

main().catch((error: unknown) => {
  const status = error instanceof ProviderAuthError ? error.status : undefined;
  console.error(
    JSON.stringify({ result: 'FAILED', error: error instanceof Error ? error.name : 'UNKNOWN', status }),
  );
  process.exit(1);
});
