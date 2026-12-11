import { readFileSync } from 'node:fs';
import { Client } from 'pg';

/**
 * Cria os papéis do banco da aplicação (U1b). Roda como tarefa ECS pontual: uma vez depois que o RDS existe e de novo depois das migrações (para os privilégios nas tabelas criadas).
 * - `kyc_migrator`: dono dos objetos; roda as migrações.
 * - `kyc_app`: usado pela API e pelo worker; só lê e grava dados (sem DDL).
 * É idempotente: pode rodar de novo sem efeito colateral (a senha dos papéis é sincronizada com o Secrets Manager).
 * Os valores vêm do ambiente da tarefa (segredos injetados pelo ECS). Nada é impresso.
 */
interface BootstrapEnv {
  host: string;
  port: number;
  database: string;
  adminUser: string;
  adminPassword: string;
  appPassword: string;
  migratorPassword: string;
  caPath?: string;
}

const MIGRATOR = 'kyc_migrator';
const APP = 'kyc_app';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

function readEnv(): BootstrapEnv {
  return {
    host: required('DB_HOST'),
    port: Number(process.env.DB_PORT ?? '5432'),
    database: required('DB_NAME'),
    adminUser: required('DB_ADMIN_USER'),
    adminPassword: required('DB_ADMIN_PASSWORD'),
    appPassword: required('DB_APP_PASSWORD'),
    migratorPassword: required('DB_MIGRATOR_PASSWORD'),
    caPath: process.env.DATABASE_SSL_CA_PATH,
  };
}

function connect(env: BootstrapEnv, user: string, password: string): Client {
  return new Client({
    host: env.host,
    port: env.port,
    database: env.database,
    user,
    password,
    ssl: { rejectUnauthorized: true, ...(env.caPath ? { ca: readFileSync(env.caPath, 'utf8') } : {}) },
  });
}

/** Literal SQL seguro para senhas (o CREATE ROLE não aceita parâmetros). */
function literal(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function quoteIdent(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

async function upsertRole(client: Client, role: string, password: string): Promise<void> {
  const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  const verb = rowCount ? 'ALTER' : 'CREATE';
  await client.query(
    `${verb} ROLE ${role} LOGIN PASSWORD ${literal(password)} NOSUPERUSER NOCREATEDB NOCREATEROLE`,
  );
}

async function main(): Promise<void> {
  const env = readEnv();
  const admin = connect(env, env.adminUser, env.adminPassword);
  await admin.connect();
  try {
    await upsertRole(admin, MIGRATOR, env.migratorPassword);
    await upsertRole(admin, APP, env.appPassword);
    await admin.query(`REVOKE ALL ON DATABASE ${quoteIdent(env.database)} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${quoteIdent(env.database)} TO ${MIGRATOR}, ${APP}`);
    await admin.query(`GRANT ALL ON SCHEMA public TO ${MIGRATOR}`);
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${APP}`);
  } finally {
    await admin.end();
  }

  // Privilégios padrão: tudo que o `kyc_migrator` criar nas migrações já nasce acessível ao `kyc_app`.
  const migrator = connect(env, MIGRATOR, env.migratorPassword);
  await migrator.connect();
  try {
    await migrator.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${MIGRATOR} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP}`,
    );
    await migrator.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${MIGRATOR} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${APP}`,
    );
    // Se as migrações já rodaram antes, concede nas tabelas existentes.
    await migrator.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP}`);
    await migrator.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP}`);
    // U3: `accounts` só muda `status`, `kyc_retry_count` e `updated_at` (os demais campos são imutáveis para a aplicação).
    const accounts = await migrator.query(`SELECT to_regclass('public.accounts') AS name`);
    if (accounts.rows[0]?.name) {
      await migrator.query(`REVOKE UPDATE ON accounts FROM ${APP}`);
      await migrator.query(`GRANT UPDATE (status, kyc_retry_count, updated_at) ON accounts TO ${APP}`);
    }
  } finally {
    await migrator.end();
  }
  console.log(JSON.stringify({ message: 'db roles ready', roles: [MIGRATOR, APP] }));
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      message: 'db bootstrap failed',
      error: error instanceof Error ? error.message : 'UNKNOWN',
    }),
  );
  process.exit(1);
});
