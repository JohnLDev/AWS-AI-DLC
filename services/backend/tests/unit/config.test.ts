import { evaluateStartup, loadConfig } from '../../src/platform/config';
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
  const { ADAPTER_IDENTITY: _identity, ...withoutMocks } = baseEnv;
  const realEnv = { ...withoutMocks, COGNITO_USER_POOL_ID: 'us-east-1_ABC', COGNITO_CLIENT_ID: 'client-1' };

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
    await expect(loadConfig(withoutMocks)).rejects.toThrow(/COGNITO_USER_POOL_ID/);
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
