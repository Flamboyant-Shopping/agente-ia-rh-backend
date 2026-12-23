// Cria ou atualiza o usuário da API no banco, com acesso só aos dados. Roda no serviço agente-rh-migrate, depois das
// migrations e com o usuário delas (agente_rh). Pode rodar várias vezes. A senha vem de DB_APP_PASSWORD e fica fora
// das migrations, que vão para o git.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const APP_USER = 'agente_rh_app';
const DATABASE = 'agente_rh';

// Um comando com erro iria inteiro, com a senha, para o log do banco: desliga esse registro só nesta sessão
const HIDE_STATEMENTS_FROM_LOG = [
  "SET log_statement = 'none'",
  "SET log_min_error_statement = 'panic'",
  'SET log_min_duration_statement = -1',
];

const GRANTS = [
  // Por padrão, todo usuário pode criar tabelas temporárias
  `REVOKE ALL ON DATABASE ${DATABASE} FROM PUBLIC`,
  `REVOKE ALL ON DATABASE ${DATABASE} FROM ${APP_USER}`,
  `GRANT CONNECT ON DATABASE ${DATABASE} TO ${APP_USER}`,
  'REVOKE CREATE ON SCHEMA public FROM PUBLIC',
  `REVOKE ALL ON SCHEMA public FROM ${APP_USER}`,
  `GRANT USAGE ON SCHEMA public TO ${APP_USER}`,
  // Tabelas e sequências que já existem
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_USER}`,
  `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_USER}`,
  // As que as próximas migrations criarem: vale para o que o usuário desta sessão (agente_rh) criar
  `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP_USER}`,
  `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${APP_USER}`,
  // O histórico das migrations é só do agente_rh
  `REVOKE ALL ON TABLE public._prisma_migrations FROM ${APP_USER}`,
];

/** Aplica tudo numa transação: com erro, o usuário fica como estava */
export async function setupAppUser(client, password) {
  for (const statement of HIDE_STATEMENTS_FROM_LOG) await client.query(statement);
  await client.query('BEGIN');
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [APP_USER]);
    if (rowCount === 0) await client.query(`CREATE ROLE ${APP_USER}`);
    await client.query(
      `ALTER ROLE ${APP_USER} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS ` +
        `CONNECTION LIMIT 10 PASSWORD ${pg.escapeLiteral(password)}`,
    );
    for (const statement of GRANTS) await client.query(statement);
    await client.query('COMMIT');
  } catch (error) {
    // Se a conexão caiu, o próprio banco desfaz; o erro que importa é o original
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function main() {
  const { DATABASE_URL: databaseUrl, DB_APP_PASSWORD: password } = process.env;
  if (!databaseUrl || !password) throw new Error('DATABASE_URL and DB_APP_PASSWORD are required');
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    await setupAppUser(client, password);
    console.log(`[database] user ${APP_USER} ready`);
  } catch (error) {
    // Só a mensagem, sem o objeto do erro, e nunca com a senha
    const reason = String(error).replaceAll(databaseUrl, '***').replaceAll(password, '***');
    throw new Error(`could not set up user ${APP_USER}: ${reason}`);
  } finally {
    await client.end().catch(() => {});
  }
}

// Só quando executado direto (os testes importam setupAppUser)
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[database] ${error.message}`);
    process.exitCode = 1;
  });
}
