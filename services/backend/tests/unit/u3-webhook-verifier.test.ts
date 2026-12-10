import { createHmac } from 'node:crypto';
import { WEBHOOK_TOLERANCE_SECONDS, verifyDiditWebhook } from '../../src/modules/kyc/domain/webhook-verifier';

/**
 * Vetores gerados fora do código (Python: `hmac` + `json.dumps(sort_keys=True, separators=(',', ':'),
 * ensure_ascii=False)`), para o teste não repetir a implementação que verifica.
 */
const SECRET = 'whsec_test_0123456789abcdef0123456789abcdef';
const OLD_SECRET = 'old_secret_0123456789abcdef0123456789abcdef';
const RAW =
  '{"webhook_type":"status.updated","session_id":"11111111-2222-3333-4444-555555555555","status":"Approved","vendor_data":"aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee","event_id":"evt-1","timestamp":1781090400,"decision":{"id_verification":{"status":"Approved","full_name":"José da Silva","score":0.98},"flags":["b","a"]}}';
const SIG_RAW = '0a014c29f834ca553756c17396b78cd76f95a5a1df59b7d9f4079f4eea3d01bc';
const SIG_V2 = '6b43e27029cfaa2483f995822df72698a6a86950a81e5eb567df8e059735f579';
const SIG_V2_OLD = 'c31d29af5e5176bd150932a0ddac23125ef43f8ee6e4aa5e1dcb841a60072236';
const SIG_RAW_OLD = '1e3f3785be1eb99e4b7d9a2df2d11205af0a3fdfcd513fe1bcd076e1a52410a2';
const TS = 1781090400;
const NOW = new Date(TS * 1000);

const verify = (
  headers: Record<string, string | string[] | undefined>,
  over: { raw?: string; now?: Date; secret?: string } = {},
) =>
  verifyDiditWebhook({
    rawBody: Buffer.from(over.raw ?? RAW, 'utf8'),
    headers: { 'x-timestamp': String(TS), ...headers },
    now: over.now ?? NOW,
    secret: over.secret ?? SECRET,
  });

describe('verificação do webhook da Didit (R-WHK-03 a 05)', () => {
  it('aceita a assinatura V2 sobre o JSON canônico', () => {
    const result = verify({ 'x-signature-v2': SIG_V2 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.envelope).toMatchObject({ event_id: 'evt-1', status: 'Approved' });
  });

  it('aceita a assinatura sobre os bytes brutos', () => {
    expect(verify({ 'x-signature': SIG_RAW }).ok).toBe(true);
  });

  it('aceita a assinatura em maiúsculas e com espaços nas pontas', () => {
    expect(verify({ 'x-signature-v2': ` ${SIG_V2.toUpperCase()} ` }).ok).toBe(true);
  });

  it('durante a troca de segredo, a Didit assina também com o anterior e o nosso ainda é o anterior', () => {
    expect(
      verify({ 'x-signature-v2': SIG_V2, 'x-signature-v2-previous': SIG_V2_OLD }, { secret: OLD_SECRET }).ok,
    ).toBe(true);
    expect(verify({ 'x-signature-previous': SIG_RAW_OLD }, { secret: OLD_SECRET }).ok).toBe(true);
  });

  it('uma assinatura de outro segredo não passa', () => {
    expect(verify({ 'x-signature-v2': SIG_V2 }, { secret: OLD_SECRET }).ok).toBe(false);
    expect(verify({ 'x-signature-v2-previous': SIG_V2_OLD }).ok).toBe(false);
  });

  it('o vetor independente confere com o HMAC calculado aqui', () => {
    expect(createHmac('sha256', SECRET).update(RAW).digest('hex')).toBe(SIG_RAW);
  });

  it('rejeita assinatura ausente, vazia ou de outro tamanho', () => {
    expect(verify({})).toEqual({ ok: false, reason: 'INVALID_SIGNATURE' });
    expect(verify({ 'x-signature-v2': '' })).toEqual({ ok: false, reason: 'INVALID_SIGNATURE' });
    expect(verify({ 'x-signature-v2': SIG_V2.slice(0, 62) })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });
    expect(verify({ 'x-signature-v2': `${SIG_V2}00` })).toEqual({ ok: false, reason: 'INVALID_SIGNATURE' });
  });

  it('rejeita qualquer alteração do corpo', () => {
    const changed = RAW.replace('"score":0.98', '"score":0.99');
    expect(verify({ 'x-signature-v2': SIG_V2 }, { raw: changed })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });
    const status = RAW.replace('"status":"Approved","vendor', '"status":"Declined","vendor');
    expect(verify({ 'x-signature-v2': SIG_V2 }, { raw: status }).ok).toBe(false);
  });

  it('a assinatura V2 sobrevive a mudanças de espaço e de ordem, e a assinatura bruta não', () => {
    const reordered = JSON.stringify(JSON.parse(RAW), null, 2);
    expect(verify({ 'x-signature-v2': SIG_V2 }, { raw: reordered }).ok).toBe(true);
    expect(verify({ 'x-signature': SIG_RAW }, { raw: reordered }).ok).toBe(false);
  });

  it('nunca aceita o cabeçalho simples', () => {
    expect(verify({ 'x-signature-simple': SIG_V2 })).toEqual({ ok: false, reason: 'INVALID_SIGNATURE' });
  });

  it('exige carimbo de tempo dentro de 300 s, nos dois sentidos', () => {
    const headers = { 'x-signature-v2': SIG_V2 };
    const at = (offset: number) => new Date((TS + offset) * 1000);
    expect(verify(headers, { now: at(WEBHOOK_TOLERANCE_SECONDS) }).ok).toBe(true);
    expect(verify(headers, { now: at(-WEBHOOK_TOLERANCE_SECONDS) }).ok).toBe(true);
    expect(verify(headers, { now: at(WEBHOOK_TOLERANCE_SECONDS + 1) })).toEqual({
      ok: false,
      reason: 'STALE_TIMESTAMP',
    });
    expect(verify(headers, { now: at(-WEBHOOK_TOLERANCE_SECONDS - 1) })).toEqual({
      ok: false,
      reason: 'STALE_TIMESTAMP',
    });
  });

  it.each([undefined, '', 'abc', '-5', '1.5', '17810904000000000'])('rejeita o carimbo %p', (value) => {
    expect(verify({ 'x-signature-v2': SIG_V2, 'x-timestamp': value })).toEqual({
      ok: false,
      reason: 'STALE_TIMESTAMP',
    });
  });

  it('corpo que não é JSON falha como assinatura inválida, sem revelar o motivo', () => {
    expect(verify({ 'x-signature': SIG_RAW }, { raw: 'not json' })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });
    expect(verify({ 'x-signature-v2': SIG_V2 }, { raw: '' })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });
  });

  it('assinatura certa com envelope fora do schema é corpo inválido', () => {
    const body = '{"status":"Approved"}';
    const signature = createHmac('sha256', SECRET).update(body).digest('hex');
    expect(verify({ 'x-signature': signature }, { raw: body })).toEqual({
      ok: false,
      reason: 'INVALID_BODY',
    });
  });

  it('usa o primeiro valor quando o cabeçalho se repete', () => {
    expect(verify({ 'x-signature-v2': [SIG_V2, 'x'] }).ok).toBe(true);
    expect(verify({ 'x-signature-v2': ['x', SIG_V2] }).ok).toBe(false);
  });
});
