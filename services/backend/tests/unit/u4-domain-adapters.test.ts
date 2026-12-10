import { createPolicy } from '../../src/platform/resilience/policies';
import { waitUntilElapsed, type Timer } from '../../src/platform/timing/min-duration';
import { firstName } from '../../src/modules/account/domain/first-name';
import { CognitoIdentityProvider } from '../../src/modules/auth/adapters/external/cognito-identity-provider';
import { MockIdentityProvider } from '../../src/modules/auth/adapters/external/mock-identity-provider';
import { cpfKeyOf, cpfKeySubject, tokenHash } from '../../src/modules/auth/domain/cpf-key';
import { IdentityUnavailableError } from '../../src/modules/auth/domain/identity';
import {
  DECAY_MS,
  MAX_LOCK_MS,
  emptyLockout,
  lockDuration,
  releaseReservation,
  reserveAttempt,
  settleSuccess,
  type LockoutState,
} from '../../src/modules/auth/domain/lockout';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(T0.getTime() + ms);

describe('escada do bloqueio (R-LCK-02)', () => {
  it.each([
    [1, 15 * MIN],
    [2, 30 * MIN],
    [3, HOUR],
    [4, 2 * HOUR],
    [5, 4 * HOUR],
    [6, 8 * HOUR],
    [7, 16 * HOUR],
    [8, 24 * HOUR],
    [9, 24 * HOUR],
    [12, 24 * HOUR],
  ])('nível %s dura %s ms', (level, duration) => {
    expect(lockDuration(level)).toBe(duration);
  });

  it('nível zero ou negativo não bloqueia, e nada passa de 24 h', () => {
    expect(lockDuration(0)).toBe(0);
    expect(lockDuration(-3)).toBe(0);
    expect(lockDuration(9)).toBeLessThanOrEqual(MAX_LOCK_MS);
  });
});

describe('reserva da tentativa (R-LCK-04 a 07)', () => {
  const fail = (state: LockoutState, now: Date) => {
    const result = reserveAttempt(state, now);
    if (result.decision !== 'ALLOW') throw new Error('expected ALLOW');
    return result;
  };

  it('a terceira falha seguida grava o bloqueio do nível 1 e zera as falhas seguidas', () => {
    const first = fail(emptyLockout(), T0);
    expect(first.locked).toBe(false);
    expect(first.state.consecutiveFailures).toBe(1);
    const second = fail(first.state, at(1_000));
    const third = fail(second.state, at(2_000));
    expect(third.locked).toBe(true);
    expect(third.state).toMatchObject({ consecutiveFailures: 0, level: 1 });
    expect(third.state.lockedUntil).toEqual(at(2_000 + 15 * MIN));
  });

  it('durante o bloqueio, recusa com o horário e não conta a tentativa', () => {
    const locked = fail(fail(fail(emptyLockout(), T0).state, T0).state, T0).state;
    const refused = reserveAttempt(locked, at(MIN));
    expect(refused).toMatchObject({ decision: 'LOCKED', retryAt: locked.lockedUntil });
    expect(refused.state).toBe(locked);
  });

  it('cada novo nível exige mais 3 erros e a duração dobra até o teto', () => {
    let state = emptyLockout();
    let now = T0;
    const durations: number[] = [];
    for (let round = 0; round < 10; round += 1) {
      for (let i = 0; i < 3; i += 1) {
        const result = fail(state, now);
        state = result.state;
      }
      durations.push(state.lockedUntil!.getTime() - now.getTime());
      now = new Date(state.lockedUntil!.getTime() + 1_000);
    }
    expect(durations).toEqual([15, 30, 60, 120, 240, 480, 960, 1440, 1440, 1440].map((m) => m * MIN));
    expect(state.level).toBe(9);
  });

  it('o nível volta a zero depois de 24 h sem erro, contadas do fim do último bloqueio', () => {
    const locked = fail(fail(fail(emptyLockout(), T0).state, T0).state, T0).state;
    const end = locked.lockedUntil!.getTime();
    // Logo depois do bloqueio, o nível continua e sobe.
    const soon = fail({ ...locked }, new Date(end + 1_000));
    expect(soon.state.level).toBe(1);
    expect(soon.state.consecutiveFailures).toBe(1);
    // 24 h depois do fim do bloqueio, recomeça do zero.
    const later = fail(locked, new Date(end + DECAY_MS));
    expect(later.state.level).toBe(0);
    expect(later.state.consecutiveFailures).toBe(1);
  });

  it('o decaimento também vale sem bloqueio vigente, contado da última falha', () => {
    const one = fail(emptyLockout(), T0).state;
    const later = fail(one, at(DECAY_MS));
    expect(later.state.consecutiveFailures).toBe(1);
    const sooner = fail(one, at(DECAY_MS - 1));
    expect(sooner.state.consecutiveFailures).toBe(2);
  });

  it('login correto zera tudo', () => {
    expect(settleSuccess()).toEqual(emptyLockout());
  });

  it('devolução: sem mudança concorrente volta ao estado anterior, e com mudança só subtrai a falha', () => {
    const before = fail(emptyLockout(), T0).state;
    const reserved = fail(before, at(1_000)).state;
    expect(releaseReservation(reserved, before, reserved)).toEqual(before);
    const other = { ...reserved, consecutiveFailures: 2 };
    expect(releaseReservation(other, before, reserved).consecutiveFailures).toBe(1);
    const zero = { ...emptyLockout(), level: 1 };
    expect(releaseReservation(zero, before, reserved)).toEqual(zero);
  });
});

describe('chaves e hashes', () => {
  it('a chave do CPF é um HMAC estável, diferente por pepper, e o prefixo tem 8 caracteres', () => {
    const key = cpfKeyOf('pepper-a-0123456789abcdef0123456789', '52998224725');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(cpfKeyOf('pepper-a-0123456789abcdef0123456789', '52998224725'));
    expect(key).not.toBe(cpfKeyOf('pepper-b-0123456789abcdef0123456789', '52998224725'));
    expect(key).not.toContain('52998224725');
    expect(cpfKeySubject(key)).toBe(key.slice(0, 8));
  });

  it('o hash do refresh token é o SHA-256 em hexadecimal', () => {
    expect(tokenHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('primeiro nome (R-HOM-01)', () => {
  it.each([
    ['Ana Souza', 'Ana'],
    ['  Maria   da Silva ', 'Maria'],
    ['João', 'João'],
    ['', null],
    ['   ', null],
    [null, null],
    [undefined, null],
  ])('%j vira %j', (input, expected) => {
    expect(firstName(input)).toBe(expected);
  });
});

describe('piso de tempo (U4-NFR-SEG-03)', () => {
  function fakeTimer() {
    const timer = { time: 0, slept: [] as number[] } as { time: number; slept: number[] } & Timer;
    timer.now = () => timer.time;
    timer.sleep = async (ms) => {
      timer.slept.push(ms);
      timer.time += ms;
    };
    return timer;
  }

  it('espera só o que falta e nunca espera se já passou do piso', async () => {
    const timer = fakeTimer();
    timer.time = 1_000;
    await waitUntilElapsed(900, 600, timer);
    expect(timer.slept).toEqual([500]);
    await waitUntilElapsed(0, 600, timer);
    await waitUntilElapsed(1_500, 0, timer);
    expect(timer.slept).toEqual([500]);
  });
});

describe('MockIdentityProvider: renovação e revogação (U4)', () => {
  let now = T0.getTime();
  const clock = () => now;
  beforeEach(() => {
    now = T0.getTime();
  });

  async function signedIn(options = {}) {
    const idp = await MockIdentityProvider.create(clock, options);
    await idp.createUser('acc-1', 'senha muito boa');
    const tokens = await idp.authenticate('acc-1', 'senha muito boa');
    if (!tokens) throw new Error('login failed');
    return { idp, tokens };
  }

  it('renova com rotação: novo par, token antigo substituído e validade total mantida', async () => {
    const { idp, tokens } = await signedIn();
    now += 20 * MIN;
    const renewed = await idp.refresh(tokens.refreshToken);
    expect(renewed?.refreshToken).toBeDefined();
    expect(renewed?.refreshToken).not.toBe(tokens.refreshToken);
    await expect(idp.verifyAccessToken(renewed!.accessToken)).resolves.toMatchObject({ accountId: 'acc-1' });
    expect(idp.refreshTokens.get(renewed!.refreshToken!)?.expiresAt).toBe(
      idp.refreshTokens.get(tokens.refreshToken)?.expiresAt,
    );
  });

  it('o token antigo vale só pela tolerância de 10 s', async () => {
    const { idp, tokens } = await signedIn();
    await idp.refresh(tokens.refreshToken);
    now += 9_000;
    await expect(idp.refresh(tokens.refreshToken)).resolves.not.toBeNull();
    now += 2_000;
    await expect(idp.refresh(tokens.refreshToken)).resolves.toBeNull();
  });

  it('recusa token vencido (7 dias), desconhecido, revogado e de usuário apagado', async () => {
    const { idp, tokens } = await signedIn();
    await expect(idp.refresh('desconhecido')).resolves.toBeNull();
    await idp.revoke(tokens.refreshToken);
    await expect(idp.refresh(tokens.refreshToken)).resolves.toBeNull();
    await idp.revoke('desconhecido');
    const second = await idp.authenticate('acc-1', 'senha muito boa');
    now += 7 * 24 * HOUR + 1;
    await expect(idp.refresh(second!.refreshToken)).resolves.toBeNull();
    now = T0.getTime();
    const third = await idp.authenticate('acc-1', 'senha muito boa');
    await idp.deleteUser('acc-1');
    await expect(idp.refresh(third!.refreshToken)).resolves.toBeNull();
  });

  it('sem rotação, não devolve novo refresh token', async () => {
    const { idp, tokens } = await signedIn({ rotation: false });
    const renewed = await idp.refresh(tokens.refreshToken);
    expect(renewed?.refreshToken).toBeUndefined();
    await expect(idp.refresh(tokens.refreshToken)).resolves.not.toBeNull();
  });

  it('usuário inexistente falha como senha errada, sem criar sessão', async () => {
    const { idp } = await signedIn();
    await expect(idp.authenticate('nao-existe', 'qualquer')).resolves.toBeNull();
    await expect(idp.authenticate('acc-1', 'senha errada')).resolves.toBeNull();
  });
});

describe('CognitoIdentityProvider: renovação e revogação (U4)', () => {
  const settings = { userPoolId: 'us-east-1_ABC', clientId: 'client-1', region: 'us-east-1' };
  const fastPolicy = () => createPolicy({ timeoutMs: 1_000, retries: 2, initialBackoffMs: 1 });
  const err = (name: string, status?: number) =>
    Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
  const build = () => {
    const send = jest.fn();
    const idp = new CognitoIdentityProvider(
      settings,
      { send } as never,
      fastPolicy(),
      (() => undefined) as never,
    );
    return { send, idp };
  };

  it('renova com GetTokensFromRefreshToken e devolve o novo refresh token quando há rotação', async () => {
    const { send, idp } = build();
    send.mockResolvedValueOnce({
      AuthenticationResult: { AccessToken: 'at2', RefreshToken: 'rt2', ExpiresIn: 900 },
    });
    await expect(idp.refresh('rt1')).resolves.toEqual({
      accessToken: 'at2',
      refreshToken: 'rt2',
      accessExpiresIn: 900,
    });
    const [command] = send.mock.calls[0] as [{ constructor: { name: string }; input: unknown }];
    expect(command.constructor.name).toBe('GetTokensFromRefreshTokenCommand');
    expect(command.input).toEqual({ ClientId: 'client-1', RefreshToken: 'rt1' });
  });

  it('sem rotação, a resposta não traz refresh token', async () => {
    const { send, idp } = build();
    send.mockResolvedValueOnce({ AuthenticationResult: { AccessToken: 'at2' } });
    await expect(idp.refresh('rt1')).resolves.toEqual({ accessToken: 'at2', accessExpiresIn: 900 });
  });

  it.each(['NotAuthorizedException', 'UserNotFoundException', 'RefreshTokenReuseException'])(
    '%s é refresh token recusado',
    async (name) => {
      const { send, idp } = build();
      send.mockRejectedValueOnce(err(name, 400));
      await expect(idp.refresh('rt1')).resolves.toBeNull();
    },
  );

  it('resposta sem access token é recusada, e erro temporário vira indisponibilidade depois das repetições', async () => {
    const { send, idp } = build();
    send.mockResolvedValueOnce({});
    await expect(idp.refresh('rt1')).resolves.toBeNull();
    send.mockReset().mockRejectedValue(err('InternalErrorException', 500));
    await expect(idp.refresh('rt1')).rejects.toBeInstanceOf(IdentityUnavailableError);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('revoga com RevokeToken e trata token já inválido como sucesso', async () => {
    const { send, idp } = build();
    send.mockResolvedValueOnce({});
    await idp.revoke('rt1');
    const [command] = send.mock.calls[0] as [{ constructor: { name: string }; input: unknown }];
    expect(command.constructor.name).toBe('RevokeTokenCommand');
    expect(command.input).toEqual({ ClientId: 'client-1', Token: 'rt1' });
    send.mockRejectedValueOnce(err('NotAuthorizedException', 400));
    await expect(idp.revoke('rt1')).resolves.toBeUndefined();
    send.mockRejectedValueOnce(err('InvalidParameterException', 400));
    await expect(idp.revoke('rt1')).resolves.toBeUndefined();
    send.mockReset().mockRejectedValue(err('TooManyRequestsException', 429));
    await expect(idp.revoke('rt1')).rejects.toBeInstanceOf(IdentityUnavailableError);
  });

  it('login de usuário inexistente (PreventUserExistenceErrors) vira credencial recusada', async () => {
    const { send, idp } = build();
    send.mockRejectedValueOnce(err('NotAuthorizedException', 400));
    await expect(idp.authenticate(crypto.randomUUID(), 'x')).resolves.toBeNull();
  });
});
