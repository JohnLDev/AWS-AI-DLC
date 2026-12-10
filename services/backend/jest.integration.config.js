/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest/presets/js-with-ts',
  // kysely, cockatiel e jose são pacotes só ESM; o ts-jest os transpila para os testes em CommonJS.
  transformIgnorePatterns: ['/node_modules/(?!(kysely|cockatiel|jose)/)'],
  testEnvironment: 'node',
  roots: ['<rootDir>/tests/integration'],
  setupFiles: ['<rootDir>/tests/property/fast-check.setup.ts'],
  moduleNameMapper: {
    '^@kyc/shared$': '<rootDir>/../../packages/shared/src/index.ts',
    '^@kyc/shared/testing$': '<rootDir>/../../packages/shared/src/testing.ts',
  },
  testTimeout: 30000,
};
