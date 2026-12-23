import { describe, expect, it } from 'vitest';
import { setupAppUser } from '../prisma/app-user.mjs';

// Script que cria o usuário da API (prisma/app-user.mjs), com cliente falso: confere os comandos enviados.
// O efeito das permissões só pode ser confirmado no servidor (docs/publicacao.md, seção 8).

const PASSWORD = "senha'falsa";

function fakeClient({ userExists = false, failOn }: { userExists?: boolean; failOn?: string } = {}) {
  const statements: string[] = [];
  return {
    statements,
    query: async (statement: string) => {
      statements.push(statement);
      if (failOn && statement.startsWith(failOn)) throw new Error('falha no banco');
      return { rowCount: userExists ? 1 : 0 };
    },
  };
}

describe('usuário da API no banco', () => {
  it('na primeira vez, cria o usuário; nas seguintes, só atualiza', async () => {
    const first = fakeClient();
    await setupAppUser(first, PASSWORD);
    expect(first.statements).toContain('CREATE ROLE agente_rh_app');

    const second = fakeClient({ userExists: true });
    await setupAppUser(second, PASSWORD);
    expect(second.statements).not.toContain('CREATE ROLE agente_rh_app');
    expect(second.statements.filter((s) => s.startsWith('ALTER ROLE'))).toHaveLength(1);
  });

  it('o usuário não é administrador e só recebe acesso aos dados, inclusive das tabelas futuras', async () => {
    const { statements, ...client } = fakeClient();
    await setupAppUser(client, PASSWORD);
    const role = statements.find((s) => s.startsWith('ALTER ROLE'));
    for (const option of ['NOSUPERUSER', 'NOCREATEDB', 'NOCREATEROLE']) expect(role).toContain(option);

    const grants = statements.filter((s) => /\bGRANT\b/.test(s)).join('\n');
    expect(grants).not.toMatch(/\b(ALL PRIVILEGES|CREATE|TEMPORARY|TRUNCATE|GRANT ALL)\b/);
    expect(grants).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES');
    expect(grants).toMatch(/ALTER DEFAULT PRIVILEGES .* GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES/);
    expect(statements).toContain('REVOKE ALL ON DATABASE agente_rh FROM PUBLIC');
  });

  it('desliga o registro de comandos no log do banco antes de enviar a senha, que vai com escape', async () => {
    const { statements, ...client } = fakeClient();
    await setupAppUser(client, PASSWORD);
    const passwordIndex = statements.findIndex((s) => s.includes('PASSWORD'));
    expect(statements[passwordIndex]).toContain("'senha''falsa'");
    expect(statements.indexOf("SET log_min_error_statement = 'panic'")).toBeLessThan(passwordIndex);
    expect(statements.indexOf("SET log_statement = 'none'")).toBeLessThan(passwordIndex);
    expect(statements.filter((s) => s.includes('senha'))).toHaveLength(1);
  });

  it('com erro, desfaz tudo e repassa a falha', async () => {
    const client = fakeClient({ failOn: 'GRANT CONNECT' });
    await expect(setupAppUser(client, PASSWORD)).rejects.toThrow('falha no banco');
    expect(client.statements.at(-1)).toBe('ROLLBACK');
    expect(client.statements).not.toContain('COMMIT');
  });
});
