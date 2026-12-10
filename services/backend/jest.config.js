/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest/presets/js-with-ts',
  // kysely, cockatiel e jose são pacotes só ESM; o ts-jest os transpila para os testes em CommonJS.
  transformIgnorePatterns: ['/node_modules/(?!(kysely|cockatiel|jose)/)'],
  testEnvironment: 'node',
  roots: ['<rootDir>/tests/unit', '<rootDir>/tests/property'],
  setupFiles: ['<rootDir>/tests/property/fast-check.setup.ts'],
  moduleNameMapper: {
    '^@kyc/shared$': '<rootDir>/../../packages/shared/src/index.ts',
    '^@kyc/shared/testing$': '<rootDir>/../../packages/shared/src/testing.ts',
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    // Entradas e adaptadores de E/S são cobertos pelos testes de integração.
    '!src/entrypoints/**',
    '!src/migrations/**',
    '!src/platform/db/database.ts',
    '!src/platform/jobs/runner.ts',
    '!src/platform/outbox/dispatcher.ts',
    '!src/platform/outbox/repository.ts',
    '!src/platform/config/aws-source.ts',
    // Adapters Postgres e composição: cobertos pelos testes de integração.
    '!src/**/adapters/persistence/**',
    '!src/platform/rate-limit/repository.ts',
    '!src/composition/**',
  ],
  coverageThreshold: { global: { lines: 80, branches: 75, functions: 80, statements: 80 } },
};
