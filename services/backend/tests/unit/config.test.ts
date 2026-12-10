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
  it('carrega a configuração local com mocks desligados por padrão (R1.4)', async () => {
    const config = await loadConfig(baseEnv);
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
    const config = await loadConfig({ ...baseEnv, ADAPTER_KYC: 'mock', FLAG_KYC_MOCK: 'true' });
    expect(config.activeMocks).toEqual(['FLAG_KYC_MOCK', 'ADAPTER_KYC']);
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
    const loader = jest.fn().mockResolvedValue({ APP_ENV: 'workshop', LOG_LEVEL: 'warn' });
    const config = await loadConfig(
      { DATABASE_URL: baseEnv.DATABASE_URL, CONFIG_SOURCE: 'aws', AWS_CONFIG_PATH: '/kyc/workshop' },
      loader,
    );
    expect(loader).toHaveBeenCalledWith('/kyc/workshop', undefined);
    expect(config).toMatchObject({ appEnv: 'workshop', logLevel: 'warn' });
  });
});
