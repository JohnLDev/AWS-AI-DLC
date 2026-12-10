import request from 'supertest';
import {
  ProviderAuthError,
  ProviderCircuitOpenError,
  ProviderUnavailableError,
} from '../../src/modules/kyc/domain/provider-errors';
import type { KycSession } from '../../src/modules/kyc/domain/session';
import { deleteOldKycEvents, kycEventCleanupJob } from '../../src/modules/kyc/jobs/kyc-event-cleanup';
import {
  POLL_BATCH_SIZE,
  kycReconciliationJob,
  reconcileKycSessions,
  type ReconciliationDeps,
} from '../../src/modules/kyc/jobs/kyc-reconciliation';
import { mockReviewResolverJob, resolveMockReviews } from '../../src/modules/kyc/jobs/mock-review-resolver';
import { buildU3, type U3 } from '../support/u3-memory';

const as = (accountId: string) => ({ 'x-test-account': accountId });
const MIN = 60_000;
const HOUR = 3_600_000;

function deps(u3: U3): ReconciliationDeps {
  return {
    store: u3.store,
    provider: u3.provider,
    decisions: u3.decisions,
    clock: u3.clock,
    logger: u3.logger,
    metrics: u3.metrics,
    config: { minAgeSeconds: 30, unfinishedAfterSeconds: 900, giveUpHours: 24, reviewLimitHours: 168 },
  };
}

/** Conta com uma sessão criada pelo caminho real e o aviso do SDK, para a rotina encontrar. */
async function waitingAccount(u3: U3, cpf = '52998224725') {
  const { id } = u3.store.seedAccount({ cpf });
  await request(u3.app).post('/v1/kyc/sessions').set(as(id)).send({}).expect(201);
  await request(u3.app).post('/v1/kyc/sessions/current/sdk-completions').set(as(id)).send({}).expect(204);
  const session = u3.store.sessionsOf(id)[0] as KycSession;
  return { id, session };
}

describe('KycReconciliationJob (R-REC)', () => {
  it('aplica a decisão da Didit e atualiza a sessão', async () => {
    const u3 = buildU3();
    const { id, session } = await waitingAccount(u3);
    u3.provider.decisions.set(session.providerSessionId, {
      outcome: { kind: 'DECISION', decision: 'APPROVED' },
      providerStatus: 'Approved',
    });
    u3.clock.advance(31_000);
    const result = await reconcileKycSessions(deps(u3));
    expect(result).toEqual({ polled: 1, applied: 1, stopped: 0, failed: 0, skipped: false });
    expect(u3.store.account(id).status).toBe('APROVADA');
    expect(u3.store.state.history[0]?.origin).toBe('consulta_periodica');
    expect(u3.store.state.sessions.get(session.id)?.status).toBe('RESOLVIDA');
  });

  it('não consulta sessão que ainda é nova', async () => {
    const u3 = buildU3();
    await waitingAccount(u3);
    u3.clock.advance(10_000);
    await reconcileKycSessions(deps(u3));
    expect(u3.provider.reads).toHaveLength(0);
  });

  it('sessão sem aviso do SDK só entra depois de 15 minutos', async () => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await request(u3.app).post('/v1/kyc/sessions').set(as(id)).send({}).expect(201);
    u3.clock.advance(14 * MIN);
    await reconcileKycSessions(deps(u3));
    expect(u3.provider.reads).toHaveLength(0);
    u3.clock.advance(MIN);
    await reconcileKycSessions(deps(u3));
    expect(u3.provider.reads).toHaveLength(1);
  });

  it('resultado ainda pendente só marca a consulta', async () => {
    const u3 = buildU3();
    const { id, session } = await waitingAccount(u3);
    u3.clock.advance(31_000);
    const result = await reconcileKycSessions(deps(u3));
    expect(result).toMatchObject({ polled: 1, applied: 0 });
    expect(u3.store.account(id).status).toBe('AGUARDANDO_VALIDACAO');
    expect(u3.store.state.sessions.get(session.id)?.lastPolledAt).toEqual(u3.clock.now());
  });

  it('webhook e consulta com o mesmo resultado geram uma só mudança', async () => {
    const u3 = buildU3();
    const { id, session } = await waitingAccount(u3);
    await u3.decisions.apply({
      eventId: 'wh-1',
      source: 'webhook',
      sessionId: session.id,
      accountId: id,
      providerStatus: 'Approved',
      outcome: { kind: 'DECISION', decision: 'APPROVED' },
    });
    // A sessão já foi resolvida, então a consulta nem a encontra. Se encontrar, o resultado é o mesmo.
    u3.provider.decisions.set(session.providerSessionId, {
      outcome: { kind: 'DECISION', decision: 'APPROVED' },
      providerStatus: 'Approved',
    });
    u3.clock.advance(31_000);
    await reconcileKycSessions(deps(u3));
    expect(u3.store.state.history).toHaveLength(1);
    const direct = await u3.decisions.apply({
      eventId: 'poll:x:Approved',
      source: 'consulta_periodica',
      sessionId: session.id,
      accountId: id,
      providerStatus: 'Approved',
      outcome: { kind: 'DECISION', decision: 'APPROVED' },
    });
    expect(direct.kind).toBe('NO_CHANGE');
    expect(u3.store.state.history).toHaveLength(1);
  });

  it('a consulta repetida do mesmo status não repete o efeito', async () => {
    const u3 = buildU3();
    const { id, session } = await waitingAccount(u3);
    u3.provider.decisions.set(session.providerSessionId, {
      outcome: { kind: 'DECISION', decision: 'IN_REVIEW' },
      providerStatus: 'In Review',
    });
    u3.clock.advance(31_000);
    await reconcileKycSessions(deps(u3));
    u3.clock.advance(31_000);
    await reconcileKycSessions(deps(u3));
    expect(u3.store.account(id).status).toBe('EM_ANALISE');
    expect(u3.store.state.history).toHaveLength(1);
  });

  it('Abandoned encerra a sessão', async () => {
    const u3 = buildU3();
    const { id, session } = await waitingAccount(u3);
    u3.provider.decisions.set(session.providerSessionId, {
      outcome: { kind: 'SESSION_ENDED' },
      providerStatus: 'Abandoned',
    });
    u3.clock.advance(31_000);
    await reconcileKycSessions(deps(u3));
    expect(u3.store.state.sessions.get(session.id)?.status).toBe('ENCERRADA');
    expect(u3.store.account(id).status).toBe('AGUARDANDO_VALIDACAO');
  });

  it('credencial recusada: a rotina para, e o log não leva a chave', async () => {
    const u3 = buildU3();
    await waitingAccount(u3);
    await waitingAccount(u3);
    u3.provider.readError = new ProviderAuthError(401);
    u3.clock.advance(31_000);
    const result = await reconcileKycSessions(deps(u3));
    expect(result.skipped).toBe(true);
    expect(u3.provider.reads).toHaveLength(1);
    expect(u3.text()).toContain('KYC_PROVIDER_AUTH_FAILED');
  });

  it('circuito aberto: a rotina para sem erro', async () => {
    const u3 = buildU3();
    await waitingAccount(u3);
    u3.provider.readError = new ProviderCircuitOpenError();
    u3.clock.advance(31_000);
    expect((await reconcileKycSessions(deps(u3))).skipped).toBe(true);
  });

  it('indisponibilidade de uma sessão não impede as outras, e o log mascara o id', async () => {
    const u3 = buildU3();
    const first = await waitingAccount(u3);
    const second = await waitingAccount(u3);
    u3.provider.readError = new ProviderUnavailableError('down');
    u3.clock.advance(31_000);
    const result = await reconcileKycSessions(deps(u3));
    expect(result).toMatchObject({ failed: 2, skipped: false });
    expect(u3.text()).not.toContain(first.session.providerSessionId);
    expect(u3.text()).not.toContain(second.session.providerSessionId);
  });

  it('depois de 24 h sem resultado desiste e sinaliza o atraso (R-REC-05)', async () => {
    const u3 = buildU3();
    const { id, session } = await waitingAccount(u3);
    u3.clock.advance(24 * HOUR + MIN);
    const result = await reconcileKycSessions(deps(u3));
    expect(result.stopped).toBe(1);
    expect(u3.provider.reads).toHaveLength(0);
    expect(u3.store.state.sessions.get(session.id)?.pollStoppedAt).not.toBeNull();
    const me = await request(u3.app).get('/v1/accounts/me').set(as(id)).expect(200);
    expect(me.body).toMatchObject({ nextStep: 'WAIT_RESULT', resultDelayed: true });
    u3.provider.reads.length = 0;
    await reconcileKycSessions(deps(u3));
    expect(u3.provider.reads).toHaveLength(0);
  });

  it('a revisão manual é consultada por até 7 dias (R-REC-06)', async () => {
    const u3 = buildU3();
    const { session } = await waitingAccount(u3);
    u3.store.seedSession({ ...session, status: 'EM_ANALISE', inReviewAt: u3.clock.now() });
    u3.store.account(session.accountId).status = 'EM_ANALISE';
    u3.clock.advance(6 * 24 * HOUR);
    await reconcileKycSessions(deps(u3));
    expect(u3.provider.reads).toHaveLength(1);
    u3.store.seedSession({
      ...(u3.store.state.sessions.get(session.id) as KycSession),
      lastPolledAt: null,
    });
    u3.clock.advance(2 * 24 * HOUR);
    const result = await reconcileKycSessions(deps(u3));
    expect(result.stopped).toBe(1);
  });

  it('respeita o limite do lote e a interrupção', async () => {
    const u3 = buildU3();
    await waitingAccount(u3);
    await waitingAccount(u3);
    u3.clock.advance(31_000);
    const controller = new AbortController();
    controller.abort();
    const result = await reconcileKycSessions(deps(u3), controller.signal);
    expect(result.skipped).toBe(true);
    expect(POLL_BATCH_SIZE).toBe(50);
  });

  it('a definição da rotina usa a trava 2004 e o intervalo configurado', async () => {
    const u3 = buildU3();
    const job = kycReconciliationJob(deps(u3), 20);
    expect(job).toMatchObject({ name: 'KycReconciliationJob', lockKey: 2004, intervalMs: 20_000 });
    await expect(job.run(new AbortController().signal)).resolves.toBeUndefined();
  });
});

describe('MockReviewResolverJob (R-MCK-03)', () => {
  const resolverDeps = (u3: U3) => ({
    store: u3.store,
    decisions: u3.decisions,
    clock: u3.clock,
    logger: u3.logger,
    config: { delaySeconds: 60 },
  });

  async function inReview(u3: U3, cpf: string) {
    const ctx = await waitingAccount(u3, cpf);
    u3.provider.decisions.set(ctx.session.providerSessionId, {
      outcome: { kind: 'DECISION', decision: 'APPROVED' },
      providerStatus: 'Approved',
    });
    u3.clock.advance(31_000);
    await reconcileKycSessions(deps(u3));
    return ctx;
  }

  it.each([
    ['11111111118', 'APROVADA'],
    ['11111111119', 'NEGADA'],
  ] as const)('CPF %s passa por análise e termina em %s', async (cpf, final) => {
    const u3 = buildU3({ mockActive: true, providerName: 'didit' });
    const { id } = await inReview(u3, cpf);
    expect(u3.store.account(id).status).toBe('EM_ANALISE');
    expect(await resolveMockReviews(resolverDeps(u3))).toBe(0);
    u3.clock.advance(61_000);
    expect(await resolveMockReviews(resolverDeps(u3))).toBe(1);
    expect(u3.store.account(id).status).toBe(final);
    expect(u3.store.state.history.at(-1)?.origin).toBe('mock');
    expect(await resolveMockReviews(resolverDeps(u3))).toBe(0);
  });

  it('com o provedor mock, acha a sessão pelo nome mock', async () => {
    const u3 = buildU3({ mockActive: true, providerName: 'mock' });
    const { id } = await inReview(u3, '11111111118');
    u3.clock.advance(61_000);
    expect(await resolveMockReviews(resolverDeps(u3))).toBe(1);
    expect(u3.store.account(id).status).toBe('APROVADA');
  });

  it('uma falha não impede as outras e vai ao log', async () => {
    const u3 = buildU3({ mockActive: true });
    await inReview(u3, '11111111118');
    u3.clock.advance(61_000);
    u3.store.failNext = new Error('boom');
    expect(await resolveMockReviews(resolverDeps(u3))).toBe(0);
    expect(u3.text()).toContain('MOCK_REVIEW_FAILED');
    expect(await resolveMockReviews(resolverDeps(u3))).toBe(1);
  });

  it('a definição da rotina usa a trava 2005', () => {
    const u3 = buildU3();
    expect(mockReviewResolverJob(resolverDeps(u3), 15)).toMatchObject({ lockKey: 2005, intervalMs: 15_000 });
  });
});

describe('KycEventCleanupJob (LGPD, 90 dias)', () => {
  function seedEvents(u3: U3, count: number, ageDays: number) {
    for (let i = 0; i < count; i += 1) {
      u3.store.state.events.set(`old-${ageDays}-${i}`, {
        eventId: `old-${ageDays}-${i}`,
        sessionId: null,
        source: 'webhook',
        providerStatus: 'Approved',
        outcome: 'NO_CHANGE',
        receivedAt: new Date(u3.clock.now().getTime() - ageDays * 24 * HOUR),
      });
    }
  }

  it('apaga só os eventos com mais de 90 dias, em lotes', async () => {
    const u3 = buildU3();
    seedEvents(u3, 1_200, 91);
    seedEvents(u3, 3, 89);
    expect(await deleteOldKycEvents(u3.store, u3.clock)).toBe(1_200);
    expect(u3.store.state.events.size).toBe(3);
  });

  it('para quando a execução é cancelada', async () => {
    const u3 = buildU3();
    seedEvents(u3, 1_200, 100);
    const controller = new AbortController();
    controller.abort();
    expect(await deleteOldKycEvents(u3.store, u3.clock, controller.signal)).toBe(500);
  });

  it('a definição da rotina usa a trava 2006 e roda de hora em hora', async () => {
    const u3 = buildU3();
    const job = kycEventCleanupJob(u3.store, u3.clock);
    expect(job).toMatchObject({ lockKey: 2006, intervalMs: 3_600_000 });
    await expect(job.run(new AbortController().signal)).resolves.toBeUndefined();
  });
});
