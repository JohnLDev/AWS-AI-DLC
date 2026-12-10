import { ACCOUNT_STATUSES, NEXT_STEPS, type AccountStatus } from '@kyc/shared';
import { deriveNextStep, AccountInvariantError } from '../../src/modules/account/domain/next-step';
import { addCalendarMonthsUtc, retryAvailableAt } from '../../src/modules/account/domain/retry-deadline';
import {
  decisionToStatus,
  evaluateTransition,
  isFinalDecision,
} from '../../src/modules/account/domain/status-machine';
import { canonicalJson } from '../../src/modules/kyc/domain/canonical-json';
import { mockEventId, pollEventId } from '../../src/modules/kyc/domain/event-id';
import { mockPolicyForCpf } from '../../src/modules/kyc/domain/mock-policy';
import { outcomeFromDiditStatus } from '../../src/modules/kyc/domain/provider-outcome';
import { PUSH_MESSAGE, isExpoPushToken, shouldNotify } from '../../src/modules/notification/domain/push';

const iso = (value: string) => new Date(value);

describe('máquina de estados da conta (R-STS)', () => {
  it('traduz a decisão para o status', () => {
    expect(decisionToStatus('APPROVED')).toBe('APROVADA');
    expect(decisionToStatus('IN_REVIEW')).toBe('EM_ANALISE');
    expect(decisionToStatus('DECLINED')).toBe('NEGADA');
    expect(isFinalDecision('IN_REVIEW')).toBe(false);
    expect(isFinalDecision('APPROVED')).toBe(true);
  });

  it.each<[AccountStatus, AccountStatus, string]>([
    ['AGUARDANDO_VALIDACAO', 'EM_ANALISE', 'CHANGE'],
    ['AGUARDANDO_VALIDACAO', 'APROVADA', 'CHANGE'],
    ['AGUARDANDO_VALIDACAO', 'NEGADA', 'CHANGE'],
    ['EM_ANALISE', 'APROVADA', 'CHANGE'],
    ['EM_ANALISE', 'NEGADA', 'CHANGE'],
    ['EM_ANALISE', 'EM_ANALISE', 'NO_CHANGE'],
    ['APROVADA', 'APROVADA', 'NO_CHANGE'],
    ['NEGADA', 'NEGADA', 'NO_CHANGE'],
    ['APROVADA', 'NEGADA', 'INVALID'],
    ['APROVADA', 'EM_ANALISE', 'INVALID'],
    ['NEGADA', 'APROVADA', 'INVALID'],
    ['NEGADA', 'EM_ANALISE', 'INVALID'],
    ['EM_ANALISE', 'AGUARDANDO_VALIDACAO', 'INVALID'],
  ])('decisão %s -> %s: %s', (from, to, expected) => {
    expect(evaluateTransition(from, to, 'DECISION')).toBe(expected);
  });

  it('a nova tentativa só reabre uma conta negada', () => {
    expect(evaluateTransition('NEGADA', 'AGUARDANDO_VALIDACAO', 'RETRY')).toBe('CHANGE');
    for (const from of ACCOUNT_STATUSES.filter((s) => s !== 'NEGADA')) {
      expect(evaluateTransition(from, 'AGUARDANDO_VALIDACAO', 'RETRY')).toBe('INVALID');
    }
    expect(evaluateTransition('NEGADA', 'APROVADA', 'RETRY')).toBe('INVALID');
  });
});

describe('soma de meses de calendário (R-RTY-02)', () => {
  it.each([
    ['2026-01-31T10:00:00.000Z', 1, '2026-02-28T10:00:00.000Z'],
    ['2026-01-31T10:00:00.000Z', 3, '2026-04-30T10:00:00.000Z'],
    ['2024-11-30T23:59:59.999Z', 3, '2025-02-28T23:59:59.999Z'],
    ['2023-11-29T08:30:00.000Z', 3, '2024-02-29T08:30:00.000Z'],
    ['2024-02-29T12:00:00.000Z', 12, '2025-02-28T12:00:00.000Z'],
    ['2026-11-15T00:00:00.000Z', 3, '2027-02-15T00:00:00.000Z'],
    ['2026-12-10T12:00:00.000Z', 3, '2027-03-10T12:00:00.000Z'],
    ['2026-10-31T12:00:00.000Z', 3, '2027-01-31T12:00:00.000Z'],
    ['2026-05-31T12:00:00.000Z', 0, '2026-05-31T12:00:00.000Z'],
  ])('%s + %s meses = %s', (start, months, expected) => {
    expect(addCalendarMonthsUtc(iso(start), months).toISOString()).toBe(expected);
  });

  it('o prazo em segundos vale no lugar dos meses', () => {
    const declined = iso('2026-12-10T12:00:00.000Z');
    expect(retryAvailableAt(declined, { months: 3, seconds: 30 }).toISOString()).toBe(
      '2026-12-10T12:00:30.000Z',
    );
    expect(retryAvailableAt(declined, { months: 3 }).toISOString()).toBe('2027-03-10T12:00:00.000Z');
  });
});

describe('próximo passo (R-ACC-02 e 03)', () => {
  const base = {
    retryCount: 0,
    maxRetries: 3,
    now: iso('2026-12-10T12:00:00.000Z'),
    declinedAt: null,
    retryWait: { months: 3 },
    activeSession: null,
  } as const;

  it('conta sem sessão ou com sessão aberta começa o KYC', () => {
    expect(deriveNextStep({ ...base, status: 'AGUARDANDO_VALIDACAO' })).toEqual({
      nextStep: 'START_KYC',
      resultDelayed: false,
    });
    expect(
      deriveNextStep({
        ...base,
        status: 'AGUARDANDO_VALIDACAO',
        activeSession: { status: 'ABERTA', pollStoppedAt: null },
      }).nextStep,
    ).toBe('START_KYC');
  });

  it('SDK concluído espera o resultado, e a desistência da consulta marca o atraso', () => {
    expect(
      deriveNextStep({
        ...base,
        status: 'AGUARDANDO_VALIDACAO',
        activeSession: { status: 'SDK_CONCLUIDO', pollStoppedAt: null },
      }),
    ).toEqual({ nextStep: 'WAIT_RESULT', resultDelayed: false });
    expect(
      deriveNextStep({
        ...base,
        status: 'AGUARDANDO_VALIDACAO',
        activeSession: { status: 'SDK_CONCLUIDO', pollStoppedAt: iso('2026-12-10T00:00:00.000Z') },
      }),
    ).toEqual({ nextStep: 'WAIT_RESULT', resultDelayed: true });
  });

  it('em análise e aprovada', () => {
    expect(deriveNextStep({ ...base, status: 'EM_ANALISE' }).nextStep).toBe('IN_REVIEW');
    expect(deriveNextStep({ ...base, status: 'APROVADA' }).nextStep).toBe('HOME');
  });

  it('negada: espera, libera no instante exato e esgota as tentativas', () => {
    const declinedAt = iso('2026-09-10T12:00:00.000Z');
    const before = deriveNextStep({
      ...base,
      status: 'NEGADA',
      declinedAt,
      now: iso('2026-12-10T11:59:59.999Z'),
    });
    expect(before.nextStep).toBe('DECLINED_RETRY_LATER');
    expect(before.retryAvailableAt?.toISOString()).toBe('2026-12-10T12:00:00.000Z');
    expect(deriveNextStep({ ...base, status: 'NEGADA', declinedAt }).nextStep).toBe('DECLINED_CAN_RETRY');
    expect(deriveNextStep({ ...base, status: 'NEGADA', declinedAt, retryCount: 3 }).nextStep).toBe(
      'DECLINED_FINAL',
    );
  });

  it('negada sem negação no histórico é um defeito', () => {
    expect(() => deriveNextStep({ ...base, status: 'NEGADA' })).toThrow(AccountInvariantError);
  });

  it('cobre todos os próximos passos conhecidos', () => {
    const seen = new Set<string>();
    const declinedAt = iso('2026-09-10T12:00:00.000Z');
    seen.add(deriveNextStep({ ...base, status: 'AGUARDANDO_VALIDACAO' }).nextStep);
    seen.add(
      deriveNextStep({
        ...base,
        status: 'AGUARDANDO_VALIDACAO',
        activeSession: { status: 'SDK_CONCLUIDO', pollStoppedAt: null },
      }).nextStep,
    );
    seen.add(deriveNextStep({ ...base, status: 'EM_ANALISE' }).nextStep);
    seen.add(deriveNextStep({ ...base, status: 'APROVADA' }).nextStep);
    seen.add(
      deriveNextStep({ ...base, status: 'NEGADA', declinedAt, now: iso('2026-10-01T00:00:00.000Z') })
        .nextStep,
    );
    seen.add(deriveNextStep({ ...base, status: 'NEGADA', declinedAt }).nextStep);
    seen.add(deriveNextStep({ ...base, status: 'NEGADA', declinedAt, retryCount: 3 }).nextStep);
    expect([...seen].sort()).toEqual([...NEXT_STEPS].sort());
  });
});

describe('mapa do mock (R-MCK-01)', () => {
  it.each([
    ['11111111110', 'APPROVED', 'APPROVED'],
    ['11111111114', 'APPROVED', 'APPROVED'],
    ['11111111115', 'DECLINED', 'DECLINED'],
    ['11111111117', 'DECLINED', 'DECLINED'],
    ['11111111118', 'IN_REVIEW', 'APPROVED'],
    ['11111111119', 'IN_REVIEW', 'DECLINED'],
  ])('CPF %s', (cpf, initial, final) => {
    expect(mockPolicyForCpf(cpf)).toEqual({ initial, final });
  });

  it('recusa CPF sem dígito final', () => {
    expect(() => mockPolicyForCpf('')).toThrow();
    expect(() => mockPolicyForCpf('1234567890x')).toThrow();
  });
});

describe('status da Didit (R-WHK-06)', () => {
  it.each([
    ['Approved', { kind: 'DECISION', decision: 'APPROVED' }],
    ['Declined', { kind: 'DECISION', decision: 'DECLINED' }],
    ['In Review', { kind: 'DECISION', decision: 'IN_REVIEW' }],
    ['Abandoned', { kind: 'SESSION_ENDED' }],
    ['Expired', { kind: 'SESSION_ENDED' }],
    ['Not Started', { kind: 'PENDING' }],
    ['In Progress', { kind: 'PENDING' }],
    ['Resubmitted', { kind: 'IGNORED' }],
    ['Kyc Expired', { kind: 'IGNORED' }],
    ['Awaiting User', { kind: 'IGNORED' }],
    ['approved', { kind: 'IGNORED' }],
    ['', { kind: 'IGNORED' }],
  ])('"%s"', (status, expected) => {
    expect(outcomeFromDiditStatus(status)).toEqual(expected);
  });
});

describe('identificadores de evento', () => {
  it('são determinísticos e distinguem a origem', () => {
    expect(pollEventId('abc', 'Approved')).toBe(pollEventId('abc', 'Approved'));
    expect(pollEventId('abc', 'Approved')).not.toBe(pollEventId('abc', 'Declined'));
    expect(mockEventId('mock-1', 'FINAL')).toBe('mock:mock-1:FINAL');
    expect(pollEventId('abc', 'Approved')).not.toBe(mockEventId('abc', 'Approved'));
  });
});

describe('JSON canônico', () => {
  it('ordena as chaves em todos os níveis, sem espaços e preservando arrays e Unicode', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'ção' } })).toBe(
      '{"a":{"c":"ção","d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });

  it('trata null, undefined e primitivos', () => {
    expect(canonicalJson({ a: null, b: undefined, c: true })).toBe('{"a":null,"c":true}');
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson('x')).toBe('"x"');
    expect(canonicalJson(1.5)).toBe('1.5');
  });
});

describe('mensagem do push (R-PSH-05 e 06)', () => {
  it('só avisa quando a análise termina', () => {
    expect(shouldNotify('EM_ANALISE', 'APROVADA')).toBe(true);
    expect(shouldNotify('EM_ANALISE', 'NEGADA')).toBe(true);
    expect(shouldNotify('AGUARDANDO_VALIDACAO', 'APROVADA')).toBe(false);
    expect(shouldNotify('AGUARDANDO_VALIDACAO', 'EM_ANALISE')).toBe(false);
    expect(shouldNotify('NEGADA', 'AGUARDANDO_VALIDACAO')).toBe(false);
    expect(shouldNotify(null, 'APROVADA')).toBe(false);
  });

  it('o texto é fixo e não revela o resultado', () => {
    const text = JSON.stringify(PUSH_MESSAGE).toLowerCase();
    expect(text).not.toMatch(/aprov|neg|recus/);
  });

  it('valida o formato do token do Expo', () => {
    expect(isExpoPushToken('ExponentPushToken[abcdefghijklmnop]')).toBe(true);
    expect(isExpoPushToken('ExpoPushToken[abcdefghij_-]')).toBe(true);
    expect(isExpoPushToken('ExponentPushToken[short]')).toBe(false);
    expect(isExpoPushToken('ExponentPushToken[abc def ghijk]')).toBe(false);
    expect(isExpoPushToken('fcm:abcdefghijkl')).toBe(false);
    expect(isExpoPushToken('')).toBe(false);
  });
});
