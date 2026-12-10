import { generateCpfEndingWith } from '@kyc/shared/testing';
import { ApiError } from '../../src/platform/http/problem';
import { PHONE_CODE } from '../../src/modules/registration/domain/phone-code';
import { hashDraftToken } from '../../src/modules/registration/domain/draft';
import { deleteExpiredDrafts } from '../../src/modules/registration/jobs/draft-cleanup';
import { ANA, ADDRESS, buildU2, completeDraft } from '../support/memory';

const IP = '203.0.113.1';
const code = async (p: Promise<unknown>) => {
  const error = await p.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof ApiError)) throw new Error(`expected ApiError, got ${String(error)}`);
  return error;
};

describe('CAD-05 rascunho', () => {
  it('cria rascunho com token só no aparelho e hash no backend (R-DRF-01)', async () => {
    const u2 = await buildU2();
    const { draftToken, view } = await u2.registration.startDraft(IP);
    expect(draftToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(view.step).toBe('PERSONAL_DATA');
    const stored = [...u2.drafts.rows.values()][0]!;
    expect(stored.tokenHash).toBe(hashDraftToken(draftToken));
    expect(stored.tokenHash).not.toContain(draftToken);
  });

  it('token inválido, expirado ou de rascunho concluído recebe sempre DRAFT_NOT_FOUND (R-DRF-02)', async () => {
    const u2 = await buildU2();
    expect((await code(u2.registration.resolve('nope'))).code).toBe('DRAFT_NOT_FOUND');
    expect((await code(u2.registration.resolve(undefined))).code).toBe('DRAFT_NOT_FOUND');
    const { draftToken } = await u2.registration.startDraft(IP);
    u2.clock.advance(168 * 3600_000);
    expect((await code(u2.registration.resolve(draftToken))).code).toBe('DRAFT_NOT_FOUND');
  });

  it('cada alteração renova a validade de 7 dias (R-DRF-03)', async () => {
    const u2 = await buildU2();
    const { draftToken } = await u2.registration.startDraft(IP);
    u2.clock.advance(6 * 24 * 3600_000);
    await u2.registration.saveAddress(await u2.registration.resolve(draftToken), ADDRESS);
    u2.clock.advance(2 * 24 * 3600_000);
    await expect(u2.registration.resolve(draftToken)).resolves.toBeTruthy();
  });

  it('retomar mantém os dados e vai para a primeira etapa incompleta', async () => {
    const u2 = await buildU2();
    const { draftToken } = await u2.registration.startDraft(IP);
    await u2.registration.savePersonalData(await u2.registration.resolve(draftToken), ANA, IP);
    await u2.registration.saveAddress(await u2.registration.resolve(draftToken), ADDRESS);
    const view = await u2.registration.getDraft(await u2.registration.resolve(draftToken));
    expect(view).toMatchObject({ step: 'PHONE', personalData: ANA, address: ADDRESS, phoneVerified: false });
  });

  it('recomeçar apaga o rascunho (R-DRF-05)', async () => {
    const u2 = await buildU2();
    const { draftToken } = await u2.registration.startDraft(IP);
    await u2.registration.discard(await u2.registration.resolve(draftToken));
    expect(u2.drafts.rows.size).toBe(0);
    expect((await code(u2.registration.resolve(draftToken))).code).toBe('DRAFT_NOT_FOUND');
  });

  it('a limpeza apaga vencidos e concluídos há mais de 24 h, em lotes (R-DRF-04)', async () => {
    const u2 = await buildU2();
    await u2.registration.startDraft(IP);
    await u2.registration.startDraft(IP);
    const { draftToken } = await u2.registration.startDraft(IP);
    u2.clock.advance(100 * 3600_000);
    await u2.registration.saveAddress(await u2.registration.resolve(draftToken), ADDRESS);
    u2.clock.advance(70 * 3600_000);
    expect(await deleteExpiredDrafts(u2.drafts, u2.clock)).toBe(2);
    expect(u2.drafts.rows.size).toBe(1);
  });

  it('limita a criação de rascunhos por IP (R-RL-01)', async () => {
    const u2 = await buildU2({ limits: { draftCreatePerIpHour: 2 } });
    await u2.registration.startDraft(IP);
    await u2.registration.startDraft(IP);
    const error = await code(u2.registration.startDraft(IP));
    expect(error.status).toBe(429);
    expect(error.extras.retryAt).toBe('2026-12-10T13:00:00.000Z');
    await expect(u2.registration.startDraft('198.51.100.7')).resolves.toBeTruthy();
    expect(u2.text()).toContain('"Limit":"draft-create:ip"');
  });
});

describe('CAD-01 e CAD-02 dados pessoais', () => {
  it('dados válidos avançam para endereço', async () => {
    const u2 = await buildU2();
    const { draftToken } = await u2.registration.startDraft(IP);
    const view = await u2.registration.savePersonalData(await u2.registration.resolve(draftToken), ANA, IP);
    expect(view.step).toBe('ADDRESS');
  });

  it('menor de 18 anos e exatamente 18 anos hoje', async () => {
    const u2 = await buildU2();
    const { draftToken } = await u2.registration.startDraft(IP);
    const draft = await u2.registration.resolve(draftToken);
    expect(
      (await code(u2.registration.savePersonalData(draft, { ...ANA, birthDate: '2008-12-11' }, IP))).code,
    ).toBe('UNDERAGE');
    await expect(
      u2.registration.savePersonalData(draft, { ...ANA, birthDate: '2008-12-10' }, IP),
    ).resolves.toMatchObject({ step: 'ADDRESS' });
    expect(
      (await code(u2.registration.savePersonalData(draft, { ...ANA, birthDate: '2030-01-01' }, IP))).code,
    ).toBe('INVALID_BIRTH_DATE');
  });

  it('CPF já cadastrado devolve CPF_ALREADY_REGISTERED', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    await u2.accountCreation.create(draft, 'cavalo azul bateria grampo', IP);
    const second = await u2.registration.startDraft(IP);
    const error = await code(
      u2.registration.savePersonalData(await u2.registration.resolve(second.draftToken), ANA, IP),
    );
    expect([error.status, error.code]).toEqual([409, 'CPF_ALREADY_REGISTERED']);
  });

  it('enumeração: CPFs diferentes por IP são limitados, e repetir o mesmo CPF não gasta o limite (R-RL-02)', async () => {
    const u2 = await buildU2({ limits: { cpfDistinctPerIpHour: 3 } });
    const { draftToken } = await u2.registration.startDraft(IP);
    const draft = await u2.registration.resolve(draftToken);
    for (let i = 0; i < 3; i += 1) {
      await u2.registration.savePersonalData(draft, { ...ANA, cpf: generateCpfEndingWith(i, i * 1000) }, IP);
    }
    await u2.registration.savePersonalData(draft, { ...ANA, cpf: generateCpfEndingWith(0, 0) }, IP);
    expect(
      (
        await code(
          u2.registration.savePersonalData(draft, { ...ANA, cpf: generateCpfEndingWith(5, 5000) }, IP),
        )
      ).status,
    ).toBe(429);
  });
});

describe('CAD-04 código do celular', () => {
  async function atPhone(simulated = true) {
    const u2 = await buildU2({ simulated });
    const { draftToken } = await u2.registration.startDraft(IP);
    await u2.registration.savePersonalData(await u2.registration.resolve(draftToken), ANA, IP);
    await u2.registration.saveAddress(await u2.registration.resolve(draftToken), ADDRESS);
    const get = () => u2.registration.resolve(draftToken);
    return { u2, get };
  }

  it('código simulado 000000 confirma o celular, e nada vai para o log', async () => {
    const { u2, get } = await atPhone();
    const sent = await u2.registration.requestPhoneCode(await get(), '+5511912345678');
    expect(sent.resendAvailableAt).toBe('2026-12-10T12:01:00.000Z');
    expect(u2.sentCodes).toEqual(['000000']);
    expect(u2.codes.rows[0]!.codeHash).not.toContain('000000');
    const view = await u2.registration.verifyPhoneCode(await get(), '000000');
    expect(view).toMatchObject({ phoneVerified: true, step: 'PASSWORD' });
    expect(u2.text()).not.toContain('000000');
  });

  it('código real tem 6 dígitos aleatórios', async () => {
    const { u2, get } = await atPhone(false);
    await u2.registration.requestPhoneCode(await get(), '+5511912345678');
    expect(u2.sentCodes[0]).toMatch(/^\d{6}$/);
  });

  it('código errado informa as tentativas restantes, e no 5º erro invalida', async () => {
    const { u2, get } = await atPhone();
    await u2.registration.requestPhoneCode(await get(), '+5511912345678');
    for (let left = 4; left >= 1; left -= 1) {
      const error = await code(u2.registration.verifyPhoneCode(await get(), '123456'));
      expect([error.code, error.extras.attemptsLeft]).toEqual(['WRONG_CODE', left]);
    }
    expect((await code(u2.registration.verifyPhoneCode(await get(), '123456'))).code).toBe(
      'TOO_MANY_ATTEMPTS',
    );
    expect((await code(u2.registration.verifyPhoneCode(await get(), '000000'))).code).toBe('NO_ACTIVE_CODE');
    expect(u2.text()).toContain('PhoneCodeTooManyAttempts');
  });

  it('código expirado em 10 minutos', async () => {
    const { u2, get } = await atPhone();
    await u2.registration.requestPhoneCode(await get(), '+5511912345678');
    u2.clock.advance(PHONE_CODE.ttlMs);
    const error = await code(u2.registration.verifyPhoneCode(await get(), '000000'));
    expect([error.status, error.code]).toEqual([410, 'CODE_EXPIRED']);
  });

  it('reenvio só depois de 60 s, e um novo código invalida o anterior', async () => {
    const { u2, get } = await atPhone();
    await u2.registration.requestPhoneCode(await get(), '+5511912345678');
    const error = await code(u2.registration.requestPhoneCode(await get(), '+5511912345678'));
    expect([error.status, error.extras.retryAt]).toEqual([429, '2026-12-10T12:01:00.000Z']);
    u2.clock.advance(60_000);
    await u2.registration.requestPhoneCode(await get(), '+5511912345678');
    expect(u2.codes.rows.filter((r) => r.invalidatedAt)).toHaveLength(1);
  });

  it('no máximo 5 códigos por celular por hora (abuso de reenvio)', async () => {
    const { u2, get } = await atPhone();
    for (let i = 0; i < 5; i += 1) {
      await u2.registration.requestPhoneCode(await get(), '+5511912345678');
      u2.clock.advance(60_000);
    }
    const error = await code(u2.registration.requestPhoneCode(await get(), '+5511912345678'));
    expect([error.status, error.extras.retryAt]).toEqual([429, '2026-12-10T13:00:00.000Z']);
  });

  it('trocar o celular exige confirmar de novo (R-PHN-07)', async () => {
    const { u2, get } = await atPhone();
    await u2.registration.requestPhoneCode(await get(), '+5511912345678');
    await u2.registration.verifyPhoneCode(await get(), '000000');
    u2.clock.advance(60_000);
    await u2.registration.requestPhoneCode(await get(), '+5521987654321');
    expect((await u2.registration.getDraft(await get())).phoneVerified).toBe(false);
  });
});

describe('CRED-02 aceites', () => {
  it('aceita a versão vigente com o horário do servidor', async () => {
    const u2 = await buildU2();
    const { draftToken } = await u2.registration.startDraft(IP);
    const view = await u2.registration.saveConsents(await u2.registration.resolve(draftToken), [
      { documentType: 'TERMS_OF_USE', documentVersion: '1.0.0' },
    ]);
    expect(view.consents).toEqual([
      { documentType: 'TERMS_OF_USE', documentVersion: '1.0.0', acceptedAt: '2026-12-10T12:00:00.000Z' },
    ]);
    expect(view.missingSteps).toContain('CONSENTS');
  });

  it('versão que não é a vigente é recusada', async () => {
    const u2 = await buildU2();
    const { draftToken } = await u2.registration.startDraft(IP);
    const error = await code(
      u2.registration.saveConsents(await u2.registration.resolve(draftToken), [
        { documentType: 'TERMS_OF_USE', documentVersion: '9.9.9' },
      ]),
    );
    expect(error.code).toBe('DOCUMENT_VERSION_NOT_CURRENT');
  });

  it('nova versão vigente invalida o aceite antigo (R-CON-04)', async () => {
    const u2 = await buildU2();
    const { draft } = await completeDraft(u2);
    expect((await u2.registration.getDraft(draft)).missingSteps).toEqual([]);
    u2.documents[0] = { ...u2.documents[0]!, version: '1.1.0' };
    const view = await u2.registration.getDraft(draft);
    expect(view.missingSteps).toEqual(['CONSENTS']);
    expect(view.consents.map((c) => c.documentType)).toEqual(['PRIVACY_POLICY']);
  });
});
