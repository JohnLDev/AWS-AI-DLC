import { ApiError } from '../../src/platform/http/problem';
import { computeRecordHash, verifyRecord } from '../../src/modules/consent/domain/record';
import { reconcileIdentities } from '../../src/modules/auth/jobs/identity-reconcile';
import { ANA, DOCUMENTS, GOOD_PASSWORD, buildU2, completeDraft } from '../support/memory';

const IP = '203.0.113.1';
const failure = async (p: Promise<unknown>) => {
  const error = await p.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof ApiError)) throw new Error(`expected ApiError, got ${String(error)}`);
  return error;
};

describe('CRED-04 criação da conta', () => {
  it('cria a conta, o histórico e os aceites, emite tokens e limpa o rascunho (R-ACC-03, 05, 07)', async () => {
    const u2 = await buildU2();
    const { draft, token } = await completeDraft(u2);
    const result = await u2.accountCreation.create(draft, GOOD_PASSWORD, IP);
    expect(result).toMatchObject({ status: 'AGUARDANDO_VALIDACAO', nextStep: 'START_KYC' });
    expect(result.tokens?.accessExpiresIn).toBe(900);
    await expect(u2.identity.verifyAccessToken(result.tokens!.accessToken)).resolves.toMatchObject({
      accountId: result.accountId,
    });
    expect(u2.accounts.history).toEqual([
      expect.objectContaining({ origin: 'cadastro', fromStatus: null, toStatus: 'AGUARDANDO_VALIDACAO' }),
    ]);
    expect(u2.accounts.consentRecords).toHaveLength(2);
    const completed = await u2.registration.resolve(token, { allowCompleted: true });
    expect(completed).toMatchObject({
      personalData: null,
      address: null,
      phone: null,
      consents: [],
      accountId: result.accountId,
    });
    expect(u2.intents.rows.size).toBe(0);
  });

  it('registros de aceite: horário do servidor, hash do documento e hash do registro verificáveis (CRED-03)', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    const { accountId } = await u2.accountCreation.create(draft, GOOD_PASSWORD, IP);
    const record = u2.accounts.consentRecords.find((r) => r.documentType === 'TERMS_OF_USE')!;
    expect(record).toMatchObject({
      accountId,
      documentVersion: '1.0.0',
      acceptedAt: '2026-12-10T12:00:00.000Z',
      recordHashVersion: 1,
    });
    expect(record.documentHash).toBe(DOCUMENTS[0]!.contentHash);
    expect(record.recordHash).toBe(computeRecordHash(record));
    await expect(u2.consents.verifyAcceptance(record.id)).resolves.toEqual({
      documentHashMatches: true,
      recordHashMatches: true,
    });
    expect(
      verifyRecord({ ...record, documentVersion: '1.0.1' }, DOCUMENTS[0]!.content).recordHashMatches,
    ).toBe(false);
    await expect(u2.consents.verifyAcceptance('nope')).resolves.toBeNull();
  });

  it('rascunho incompleto devolve DRAFT_INCOMPLETE com as etapas que faltam', async () => {
    const u2 = await buildU2();
    const { draftToken } = await u2.registration.startDraft(IP);
    const error = await failure(
      u2.accountCreation.create(await u2.registration.resolve(draftToken), GOOD_PASSWORD, IP),
    );
    expect([error.status, error.code, error.extras.missingSteps]).toEqual([
      409,
      'DRAFT_INCOMPLETE',
      ['PERSONAL_DATA', 'ADDRESS', 'PHONE', 'PHONE_CODE', 'CONSENTS'],
    ]);
  });

  it('senha fraca, com CPF ou vazada é recusada antes de criar o usuário (CRED-01)', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    expect((await failure(u2.accountCreation.create(draft, 'curta', IP))).extras.reasons).toEqual([
      'TOO_SHORT',
    ]);
    expect((await failure(u2.accountCreation.create(draft, `x${ANA.cpf}`, IP))).extras.reasons).toEqual([
      'CONTAINS_CPF',
    ]);
    u2.breach.next = { result: 'BREACHED' };
    expect((await failure(u2.accountCreation.create(draft, GOOD_PASSWORD, IP))).code).toBe(
      'BREACHED_PASSWORD',
    );
    expect(u2.accounts.accounts.size).toBe(0);
  });

  it('Pwned Passwords indisponível: o cadastro segue e o evento é registrado (U2-NFR-CON-01)', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    u2.breach.next = { result: 'SKIPPED', reason: 'CIRCUIT_OPEN' };
    await expect(u2.accountCreation.create(draft, GOOD_PASSWORD, IP)).resolves.toMatchObject({
      nextStep: 'START_KYC',
    });
    expect(u2.text()).toContain('PWNED_CHECK_UNAVAILABLE');
    expect(u2.text()).toContain('"Reason":"CIRCUIT_OPEN"');
    expect(u2.text()).not.toContain(GOOD_PASSWORD);
  });

  it('falha na transação: compensa apagando o usuário do provedor (R-ACC-03)', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    u2.accounts.failNextTransaction = new Error('db down');
    await expect(u2.accountCreation.create(draft, GOOD_PASSWORD, IP)).rejects.toThrow('db down');
    expect(u2.accounts.accounts.size).toBe(0);
    expect(u2.intents.rows.size).toBe(0);
  });

  it('compensação falhou: a intenção fica para a conciliação, que apaga o usuário depois de 15 min', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    u2.accounts.failNextTransaction = new Error('db down');
    const deleteUser = jest.spyOn(u2.identity, 'deleteUser').mockRejectedValueOnce(new Error('cognito down'));
    await expect(u2.accountCreation.create(draft, GOOD_PASSWORD, IP)).rejects.toThrow('db down');
    expect(u2.intents.rows.size).toBe(1);
    expect(u2.text()).toContain('IDENTITY_COMPENSATION_FAILED');
    deleteUser.mockRestore();
    const deps = {
      intents: u2.intents,
      accounts: u2.accounts,
      identity: u2.identity,
      clock: u2.clock,
      logger: u2.logger,
    };
    expect(await reconcileIdentities(deps)).toEqual({ deleted: 0, kept: 0, failed: 0 });
    u2.clock.advance(16 * 60_000);
    expect(await reconcileIdentities(deps)).toEqual({ deleted: 1, kept: 0, failed: 0 });
    expect(u2.intents.rows.size).toBe(0);
  });

  it('conciliação: mantém o usuário se a conta existe, e alarma depois de 3 falhas', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    const { accountId } = await u2.accountCreation.create(draft, GOOD_PASSWORD, IP);
    await u2.intents.create(accountId, u2.clock.now());
    await u2.intents.create('orphan-1', u2.clock.now());
    u2.clock.advance(16 * 60_000);
    jest.spyOn(u2.identity, 'deleteUser').mockRejectedValue(new Error('down'));
    const deps = {
      intents: u2.intents,
      accounts: u2.accounts,
      identity: u2.identity,
      clock: u2.clock,
      logger: u2.logger,
    };
    expect(await reconcileIdentities(deps)).toEqual({ deleted: 0, kept: 1, failed: 1 });
    await reconcileIdentities(deps);
    expect(u2.text()).not.toContain('IDENTITY_ORPHANED');
    await reconcileIdentities(deps);
    expect(u2.text()).toContain('IDENTITY_ORPHANED');
    expect(u2.text()).toContain('"IdentityOrphaned":1');
  });

  it('CPF concorrente: uma conta é criada e a outra recebe 409, sem usuário extra (R-ACC-04)', async () => {
    const u2 = await buildU2();
    const a = await completeDraft(u2);
    const b = await completeDraft(u2);
    const results = await Promise.allSettled([
      u2.accountCreation.create(a.draft, GOOD_PASSWORD, IP),
      u2.accountCreation.create(b.draft, GOOD_PASSWORD, IP),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect((rejected[0]!.reason as ApiError).code).toBe('CPF_ALREADY_REGISTERED');
    expect(u2.accounts.accounts.size).toBe(1);
    const winner = (fulfilled[0] as PromiseFulfilledResult<{ accountId: string }>).value.accountId;
    expect(u2.identity.hasUser(winner)).toBe(true);
    expect(u2.intents.rows.size).toBe(0);
  });

  it('repetição segura com a mesma senha devolve a mesma conta; com outra, INVALID_CREDENTIALS (R-ACC-06)', async () => {
    const u2 = await buildU2();
    const { draft, token } = await completeDraft(u2);
    const first = await u2.accountCreation.create(draft, GOOD_PASSWORD, IP);
    const completed = await u2.registration.resolve(token, { allowCompleted: true });
    await expect(u2.accountCreation.create(completed, GOOD_PASSWORD, IP)).resolves.toMatchObject({
      accountId: first.accountId,
    });
    expect((await failure(u2.accountCreation.create(completed, 'outra senha qualquer', IP))).code).toBe(
      'INVALID_CREDENTIALS',
    );
  });

  it('se a emissão de tokens falhar, a conta existe e o próximo passo é o login (R-ACC-05)', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    jest.spyOn(u2.identity, 'authenticate').mockRejectedValueOnce(new Error('down'));
    const result = await u2.accountCreation.create(draft, GOOD_PASSWORD, IP);
    expect(result).toEqual({
      accountId: expect.any(String),
      status: 'AGUARDANDO_VALIDACAO',
      nextStep: 'SIGN_IN',
    });
  });

  it('limita a criação de conta por IP (R-RL-03)', async () => {
    const u2 = await buildU2({ limits: { accountCreatePerIpHour: 1 } });
    const { draft } = await completeDraft(u2);
    await failure(u2.accountCreation.create(draft, 'curta', IP));
    expect((await failure(u2.accountCreation.create(draft, GOOD_PASSWORD, IP))).status).toBe(429);
  });
});
