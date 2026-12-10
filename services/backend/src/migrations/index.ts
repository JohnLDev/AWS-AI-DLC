import type { Migration, MigrationProvider } from 'kysely/migration';
import * as m001 from './001_platform';
import * as m002 from './002_registration';
import * as m003 from './003_kyc';

/** Ordem das migrações. U3 e U4 acrescentam as suas aqui. Toda migração é compatível com a versão anterior. */
export const migrations: Record<string, Migration> = {
  '001_platform': m001,
  '002_registration': m002,
  '003_kyc': m003,
};

export const migrationProvider: MigrationProvider = {
  getMigrations: async () => migrations,
};
