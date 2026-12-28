import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Confere só o texto da migration e do código: o efeito das travas precisa de um PostgreSQL e é testado no servidor
// (docs/publicacao.md, seção 10).

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const sql = read('prisma/migrations/20261224180000_knowledge_base/migration.sql');

describe('migration da base de conhecimento', () => {
  it('tem as travas da versão aprovada', () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX .* ON "knowledge_item_versions"\("item_id"\) WHERE "status" = 'approved'/);
    expect(sql).toMatch(/CHECK \("status" <> 'approved' OR \("approved_at" IS NOT NULL AND "approved_by" IS NOT NULL/);
    expect(sql).toMatch(/BEFORE UPDATE OR DELETE ON "knowledge_item_versions"/);
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE OR DELETE ON "knowledge_variations"/);
  });

  it('só cria: não mexe nas tabelas que já existem nem nas permissões', () => {
    expect(sql).not.toMatch(/\b(DROP|TRUNCATE|GRANT|REVOKE|SECURITY DEFINER)\b/);
    const altered = [...sql.matchAll(/(?:ALTER|CREATE) TABLE "(\w+)"/g)].map(([, table]) => table);
    expect(new Set(altered)).toEqual(new Set(['knowledge_items', 'knowledge_item_versions', 'knowledge_variations']));
  });
});

describe('isolamento da base no banco', () => {
  /** Arquivos de src, menos o cliente gerado do Prisma */
  const sources = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path.endsWith('.ts') && !path.startsWith('generated/'));

  it('só os comandos usam a carga, a conferência e a conexão da base: a API nunca', () => {
    const users = sources.filter((path) =>
      /import[^;]*(connectKnowledge|knowledge-load\.js|knowledge-check\.js|knowledge-command\.js)/.test(read(`src/${path}`)),
    );
    expect(users.sort()).toEqual([
      'scripts/check-knowledge-base.ts',
      'scripts/knowledge-command.ts',
      'scripts/load-knowledge-base.ts',
    ]);
  });

  it('a exclusão por prazo não conhece as tabelas da base', () => {
    const files = sources.filter((path) => path.includes('retention'));
    expect(files.length).toBeGreaterThan(0);
    for (const path of files) expect(read(`src/${path}`), path).not.toMatch(/knowledge/i);
  });

  it('o backup leva o banco inteiro, sem escolher tabelas', () => {
    const dump = read('scripts/backup.sh')
      .split('\n')
      .find((line) => line.startsWith('docker exec') && line.includes('pg_dump'));
    expect(dump).toBeDefined();
    expect(dump).not.toMatch(/ (-t|-T|-n|-N|--table|--exclude\S*|--schema\S*|-a|-s)\b/);
  });
});
