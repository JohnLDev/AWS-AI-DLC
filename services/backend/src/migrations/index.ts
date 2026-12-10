import type { Migration, MigrationProvider } from 'kysely/migration';
import * as m001 from './001_platform';
import * as m002 from './002_registration';
import * as m003 from './003_kyc';
import * as m004 from './004_auth_sessions';

/** Ordem das migrações. as unidades acrescentam as suas aqui. Toda migração é compatível com a versão anterior. */
export const migrations: Record<string, Migration> = {
  '001_platform': m001,
  '002_registration': m002,
  '003_kyc': m003,
  '004_auth_sessions': m004,
};

export const migrationProvider: MigrationProvider = {
  getMigrations: async () => migrations,
};
