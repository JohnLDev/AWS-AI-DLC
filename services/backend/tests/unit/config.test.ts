import { evaluateStartup, loadConfig } from '../../src/platform/config';
import { diditBaseUrlProblem, validateKycSettings } from '../../src/platform/config/kyc';
import { envSchema } from '../../src/platform/config/schema';
import { baseEnv } from '../helpers';

const noMocks = {
  kycMock: false,
  phoneCodeSimulated: false,
  adapters: { kyc: 'real', identity: 'real', push: 'real' },
} as const;

describe('evaluateStartup (R1)', () => {
  it('recusa APP_ENV ausente', () => {
    expect(evaluateStartup(undefined, noMocks)).toMatchObject({ allowed: false, reason: 'INVALID_APP_ENV' });
  });

  it('recusa APP_ENV desconhecido, inclusive production enquanto ele não existe', () => {
    expect(evaluateStartup('production', noMocks)).toMatchObject({
      allowed: false,
      reason: 'INVALID_APP_ENV',
    });
  });

  it('aceita local e workshop com mocks ligados', () => {
    const mocks = { ...noMocks, kycMock: true };
    expect(evaluateStartup('local', mocks)).toMatchObject({ allowed: true, activeMocks: ['FLAG_KYC_MOCK'] });
    expect(evaluateStartup('workshop', mocks)).toMatchObject({ allowed: true });
  });

  it('recusa mock em ambiente que não permite mock (regra futura de produção)', () => {
    const rules = {
      knownEnvironments: ['local', 'workshop', 'production'],
      mockAllowedEnvironments: ['local', 'workshop'],
    };
    expect(evaluateStartup('production', { ...noMocks, phoneCodeSimulated: true }, rules)).toMatchObject({
      allowed: false,
      reason: 'MOCK_NOT_ALLOWED',
    });
    expect(evaluateStartup('production', noMocks, rules)).toMatchObject({ allowed: true });
  });
});

describe('loadConfig', () => {
  const { ADAPTER_IDENTITY: _identity, ADAPTER_KYC: _kyc, ADAPTER_PUSH: _push, ...withoutMocks } = baseEnv;
  const DIDIT = {
    DIDIT_API_KEY: 'api-key-test',
    DIDIT_WEBHOOK_SECRET: 'w'.repeat(32),
    DIDIT_WORKFLOW_ID: 'wf-1',
  };
  const realEnv = {
    ...withoutMocks,
    COGNITO_USER_POOL_ID: 'us-east-1_ABC',
    COGNITO_CLIENT_ID: 'client-1',
    ...DIDIT,
  };

  it('carrega a configuração local com mocks desligados por padrão (R1.4)', async () => {
    const config = await loadConfig(realEnv);
    expect(config.appEnv).toBe('local');
    expect(config.activeMocks).toEqual([]);
    expect(config.mocks.adapters).toEqual({ kyc: 'real', identity: 'real', push: 'real' });
    expect(config.database.poolMax).toBe(10);
  });

  it('usa pool de 5 no worker', async () => {
    const config = await loadConfig({ ...baseEnv, SERVICE_NAME: 'worker' });
    expect(config.database.poolMax).toBe(5);
  });

  it('liga mocks só com configuração explícita', async () => {
    const config = await loadConfig({ ...realEnv, ADAPTER_KYC: 'mock', FLAG_KYC_MOCK: 'true' });
    expect(config.activeMocks).toEqual(['FLAG_KYC_MOCK', 'ADAPTER_KYC']);
  });

  it('a API não inicia sem os peppers, e eles precisam ser diferentes (U2-NFR-SEG-04)', async () => {
    const { PHONE_CODE_PEPPER: _p, ...noPepper } = baseEnv;
    await expect(loadConfig(noPepper)).rejects.toMatchObject({ reason: 'INVALID_CONFIG' });
    await expect(loadConfig({ ...noPepper, SERVICE_NAME: 'worker' })).resolves.toMatchObject({
      service: 'worker',
    });
    await expect(loadConfig({ ...baseEnv, RATE_LIMIT_PEPPER: baseEnv.PHONE_CODE_PEPPER })).rejects.toThrow(
      /must differ/,
    );
  });

  it('identidade real exige o Cognito; IP pelo CloudFront só com configuração da AWS', async () => {
    await expect(loadConfig({ ...withoutMocks, ...DIDIT })).rejects.toThrow(/COGNITO_USER_POOL_ID/);
    await expect(loadConfig({ ...baseEnv, CLIENT_IP_SOURCE: 'cloudfront' })).rejects.toThrow(
      /CLIENT_IP_SOURCE/,
    );
  });

  it('recusa sem APP_ENV com o código CONFIG_STARTUP_REFUSED', async () => {
    await expect(loadConfig({ DATABASE_URL: baseEnv.DATABASE_URL })).rejects.toMatchObject({
      code: 'CONFIG_STARTUP_REFUSED',
      reason: 'INVALID_APP_ENV',
    });
  });

  it('recusa sem DATABASE_URL', async () => {
    await expect(loadConfig({ APP_ENV: 'local' })).rejects.toMatchObject({ reason: 'INVALID_CONFIG' });
  });

  it('recusa valores inválidos sem expor os valores', async () => {
    await expect(loadConfig({ ...baseEnv, PORT: 'abc', FLAG_KYC_MOCK: 'yes' })).rejects.toThrow(
      /PORT, FLAG_KYC_MOCK/,
    );
  });

  it('com CONFIG_SOURCE=aws, exige AWS_CONFIG_PATH e usa o carregador da AWS', async () => {
    await expect(loadConfig({ ...baseEnv, CONFIG_SOURCE: 'aws' })).rejects.toMatchObject({
      reason: 'INVALID_CONFIG',
    });
    const loader = jest.fn().mockResolvedValue({
      APP_ENV: 'workshop',
      LOG_LEVEL: 'warn',
      PHONE_CODE_PEPPER: baseEnv.PHONE_CODE_PEPPER,
      RATE_LIMIT_PEPPER: baseEnv.RATE_LIMIT_PEPPER,
      ADAPTER_IDENTITY: 'mock',
      ADAPTER_KYC: 'mock',
      CLIENT_IP_SOURCE: 'cloudfront',
    });
    const config = await loadConfig(
      { DATABASE_URL: baseEnv.DATABASE_URL, CONFIG_SOURCE: 'aws', AWS_CONFIG_PATH: '/kyc/workshop' },
      loader,
    );
    expect(loader).toHaveBeenCalledWith('/kyc/workshop', undefined);
    expect(config).toMatchObject({ appEnv: 'workshop', logLevel: 'warn', clientIpSource: 'cloudfront' });
  });
});

describe('loadConfig: KYC e notificação (U3)', () => {
  const DIDIT = {
    DIDIT_API_KEY: 'api-key-test',
    DIDIT_WEBHOOK_SECRET: 'w'.repeat(32),
    DIDIT_WORKFLOW_ID: 'wf-1',
  };
  const realKyc = { ...baseEnv, ADAPTER_KYC: 'real' };

  it('com ADAPTER_KYC=real, a API não inicia sem as três credenciais da Didit (R-CFG-01)', async () => {
    for (const name of Object.keys(DIDIT)) {
      const incomplete = { ...realKyc, ...DIDIT, [name]: '' };
      await expect(loadConfig(incomplete)).rejects.toMatchObject({ reason: 'INVALID_CONFIG' });
      await expect(loadConfig(incomplete)).rejects.toThrow(new RegExp(name));
    }
    await expect(loadConfig({ ...realKyc, ...DIDIT })).resolves.toMatchObject({
      kyc: { didit: { workflowId: 'wf-1', baseUrl: 'https://verification.didit.me' } },
    });
  });

  it('o worker exige a chave e o workflow, mas não o segredo do webhook', async () => {
    const worker = { ...realKyc, SERVICE_NAME: 'worker', DIDIT_API_KEY: 'k', DIDIT_WORKFLOW_ID: 'wf-1' };
    await expect(loadConfig(worker)).resolves.toMatchObject({ service: 'worker' });
    await expect(loadConfig({ ...worker, DIDIT_API_KEY: '' })).rejects.toThrow(/DIDIT_API_KEY/);
  });

  it('o segredo do webhook precisa de 32 caracteres ou mais, e a mensagem não traz o valor', async () => {
    const short = 'segredo-curto-demais';
    const error = await loadConfig({ ...realKyc, ...DIDIT, DIDIT_WEBHOOK_SECRET: short }).catch(
      (e: Error) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/DIDIT_WEBHOOK_SECRET must have at least 32/);
    expect((error as Error).message).not.toContain(short);
  });

  it('com o mock, as credenciais da Didit são dispensadas e os padrões da U3 valem', async () => {
    const config = await loadConfig(baseEnv);
    expect(config.kyc).toMatchObject({
      pollIntervalSeconds: 300,
      pollMinAgeSeconds: 600,
      pollUnfinishedAfterSeconds: 900,
      pollGiveUpHours: 24,
      reviewPollLimitHours: 168,
      mockReviewDelaySeconds: 60,
      retry: { waitMonths: 3, maxRetries: 3 },
      limits: { sessionPerAccountHour: 5, accountReadPerAccountMinute: 120, webhookPerOriginMinute: 600 },
    });
    expect(config.kyc.retry.waitSeconds).toBeUndefined();
    expect(config.notification.limits.pushTokenPerAccountHour).toBe(20);
    expect(config.activeMocks).toEqual(expect.arrayContaining(['ADAPTER_KYC', 'ADAPTER_PUSH']));
  });

  it('variável vazia no .env conta como ausente, e os valores numéricos são validados', async () => {
    const config = await loadConfig({ ...baseEnv, EXPO_ACCESS_TOKEN: '  ', KYC_RETRY_WAIT_SECONDS: '' });
    expect(config.notification.expoAccessToken).toBeUndefined();
    expect(config.kyc.retry.waitSeconds).toBeUndefined();
    await expect(loadConfig({ ...baseEnv, KYC_RETRY_WAIT_SECONDS: '0' })).rejects.toThrow(
      /KYC_RETRY_WAIT_SECONDS/,
    );
    await expect(loadConfig({ ...baseEnv, KYC_POLL_INTERVAL_SECONDS: 'abc' })).rejects.toThrow(
      /KYC_POLL_INTERVAL_SECONDS/,
    );
    await expect(loadConfig({ ...baseEnv, KYC_RETRY_WAIT_SECONDS: '120' })).resolves.toMatchObject({
      kyc: { retry: { waitSeconds: 120 } },
    });
  });

  it('DIDIT_BASE_URL só aceita https, e fora de local e workshop só o domínio da Didit', async () => {
    await expect(loadConfig({ ...baseEnv, DIDIT_BASE_URL: 'http://verification.didit.me' })).rejects.toThrow(
      /DIDIT_BASE_URL must use https/,
    );
    expect(diditBaseUrlProblem('https://verification.didit.me', 'production')).toBeNull();
    expect(diditBaseUrlProblem('https://evil.example.com', 'production')).toMatch(
      /outside local and workshop/,
    );
    expect(diditBaseUrlProblem('https://sandbox.example.com', 'workshop')).toBeNull();
    expect(diditBaseUrlProblem('não é url', 'local')).toMatch(/valid URL/);
  });

  it('KYC_RETRY_WAIT_SECONDS é recusada fora de local e workshop (R-CFG-04)', () => {
    const env = envSchema.parse({ ...baseEnv, KYC_RETRY_WAIT_SECONDS: '120' });
    expect(validateKycSettings(env, 'workshop')).toBeNull();
    expect(validateKycSettings(env, 'production')).toMatch(/only accepted in local and workshop/);
  });
});

describe('configuração do acesso (U4)', () => {
  it('usa os padrões e valida os limites', async () => {
    const config = await loadConfig({ ...baseEnv });
    expect(config.auth).toEqual({
      limits: { loginPerIpMinute: 20, loginCpfDistinctPerIpHour: 100, refreshPerIpMinute: 60 },
      loginFailureMinMs: 600,
    });
    const custom = await loadConfig({
      ...baseEnv,
      LOGIN_FAILURE_MIN_MS: '0',
      RATE_LIMIT_LOGIN_PER_IP_MINUTE: '5',
    });
    expect(custom.auth.loginFailureMinMs).toBe(0);
    expect(custom.auth.limits.loginPerIpMinute).toBe(5);
  });

  it.each([
    ['LOGIN_FAILURE_MIN_MS', '5001'],
    ['LOGIN_FAILURE_MIN_MS', '-1'],
    ['RATE_LIMIT_REFRESH_PER_IP_MINUTE', '0'],
  ])('recusa %s=%s', async (name, value) => {
    await expect(loadConfig({ ...baseEnv, [name]: value })).rejects.toThrow();
  });
});
