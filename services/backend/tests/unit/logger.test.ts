import { maskCpf } from '@kyc/shared';
import { emitMetric } from '../../src/platform/observability/metrics';
import { runWithContext } from '../../src/platform/observability/context';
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
