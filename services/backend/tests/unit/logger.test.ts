import { maskCpf } from '@kyc/shared';
import { emitMetric } from '../../src/platform/observability/metrics';
import { runWithContext } from '../../src/platform/observability/context';
import { maskTail } from '../../src/platform/observability/mask';
import { memoryLogger } from '../helpers';

describe('logger (SECURITY-03)', () => {
  it('oculta campos sensíveis no primeiro e no segundo nível', () => {
    const { logger, text } = memoryLogger();
    logger.info(
      {
        cpf: '52998224725',
        password: 'S3nha!',
        input: {
          email: 'ana@example.com',
          fullName: 'Ana Souza',
          refreshToken: 'rt',
          verificationCode: '123456',
        },
      },
      'test',
    );
    const out = text();
    for (const secret of ['52998224725', 'S3nha!', 'ana@example.com', 'Ana Souza', '"rt"', '123456']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[REDACTED]');
  });

  it('mantém códigos de erro visíveis e permite CPF mascarado', () => {
    const { logger, lines } = memoryLogger();
    logger.warn(
      { errorCode: 'LOCKED', code: 'CPF_ALREADY_REGISTERED', cpfMasked: maskCpf('52998224725') },
      'x',
    );
    expect(lines[0]).toMatchObject({
      errorCode: 'LOCKED',
      code: 'CPF_ALREADY_REGISTERED',
      cpfMasked: '***.***.***-25',
    });
  });

  it('inclui timestamp, level, service e correlationId', () => {
    const { logger, lines } = memoryLogger('worker');
    runWithContext({ correlationId: 'abc' }, () => logger.info('hello'));
    expect(lines[0]).toMatchObject({
      level: 'info',
      service: 'worker',
      correlationId: 'abc',
      message: 'hello',
    });
    expect(typeof lines[0]?.time).toBe('string');
  });

  it('emitMetric gera EMF', () => {
    const { logger, lines } = memoryLogger();
    emitMetric(logger, 'OutboxPending', 3, 'Count', { EventType: 'AccountStatusChanged' });
    expect(lines[0]).toMatchObject({
      OutboxPending: 3,
      EventType: 'AccountStatusChanged',
      _aws: {
        CloudWatchMetrics: [
          { Namespace: 'KycOnboarding', Dimensions: [['EventType']], Metrics: [{ Name: 'OutboxPending' }] },
        ],
      },
    });
  });
});

describe('logger: credenciais da Didit e do Expo (U3-NFR-SEG-05)', () => {
  it('oculta chaves, segredos, assinaturas e tokens, inclusive em cabeçalhos', () => {
    const { logger, text } = memoryLogger();
    logger.info(
      {
        apiKey: 'chave-didit-1',
        DIDIT_WEBHOOK_SECRET: 'segredo-webhook-2',
        pushToken: 'ExponentPushToken[abc-3]',
        session_token: 'sessao-4',
        req: {
          headers: { 'x-signature-v2': 'assinatura-5', 'x-api-key': 'chave-6', 'x-timestamp': '1796000000' },
        },
        headers: { 'x-signature': 'assinatura-7', 'x-signature-v2-previous': 'assinatura-8' },
        input: { signature: 'assinatura-9', expoPushToken: 'ExpoPushToken[xyz-10]' },
      },
      'teste',
    );
    const out = text();
    for (const secret of [
      'chave-didit-1',
      'segredo-webhook-2',
      'abc-3',
      'sessao-4',
      'assinatura-5',
      'chave-6',
      'assinatura-7',
      'assinatura-8',
      'assinatura-9',
      'xyz-10',
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('1796000000');
  });

  it('maskTail mostra só os últimos 4 caracteres e esconde valores curtos', () => {
    expect(maskTail('ExponentPushToken[abcdefghij1234]')).toBe('***234]');
    expect(maskTail('abc')).toBe('***');
    expect(maskTail('12345678')).toBe('***');
    expect(maskTail('123456789')).toBe('***6789');
    expect(maskTail(undefined)).toBe('***');
    expect(maskTail(null)).toBe('***');
  });
});
