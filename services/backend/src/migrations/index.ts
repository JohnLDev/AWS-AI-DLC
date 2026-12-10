import type { Migration, MigrationProvider } from 'kysely/migration';
import * as m001 from './001_platform';

/** Ordem das migrações. U2 a U4 acrescentam as suas aqui. Toda migração é compatível com a versão anterior. */
export const migrations: Record<string, Migration> = {
  '001_platform': m001,
};

export const migrationProvider: MigrationProvider = {
  getMigrations: async () => migrations,
};
