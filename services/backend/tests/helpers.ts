import { Writable } from 'node:stream';
import { createLogger } from '../src/platform/observability/logger';

/** Logger que guarda as linhas em memória, para verificar o que vai para o log. */
export function memoryLogger(service: 'api' | 'worker' = 'api') {
  const lines: Record<string, unknown>[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _enc, callback) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(line));
      callback();
    },
  });
  const logger = createLogger({ service, level: 'debug', version: 'test', destination });
  return { logger, lines, text: () => lines.map((l) => JSON.stringify(l)).join('\n') };
}

export const TEST_PHONE_PEPPER = 'test-phone-pepper-0123456789abcdef0123';
export const TEST_RATE_PEPPER = 'test-rate-pepper-0123456789abcdef01234';

export const baseEnv = {
  APP_ENV: 'local',
  DATABASE_URL: 'postgres://kyc:kyc_local_only@localhost:5432/kyc',
  PHONE_CODE_PEPPER: TEST_PHONE_PEPPER,
  RATE_LIMIT_PEPPER: TEST_RATE_PEPPER,
  ADAPTER_IDENTITY: 'mock',
  ADAPTER_KYC: 'mock',
  ADAPTER_PUSH: 'mock',
};
