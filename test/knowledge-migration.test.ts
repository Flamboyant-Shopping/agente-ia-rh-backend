import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { knowledgeItems } from '../src/data/loader.js';
import { EMBEDDING_DIMENSIONS } from '../src/knowledge/stored-embeddings.js';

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

describe('migration da leitura da base', () => {
  const reading = read('prisma/migrations/20261228120000_knowledge_reading/migration.sql');

  it('dá a cada item já gravado o lugar que ele tem no base.json', () => {
    const positions = [...reading.matchAll(/\('([\w-]+)', (\d+)\)/g)].map(([, id, position]) => [id, Number(position)]);
    expect(positions).toEqual(knowledgeItems.map(({ id }, index) => [id, index]));
  });

  it('usa vetores de 384 dimensões e só acrescenta: nada é apagado nem perde permissão', () => {
    expect(reading.match(/ vector\(384\) NOT NULL/g)).toHaveLength(2);
    expect(EMBEDDING_DIMENSIONS).toBe(384);
    expect(reading).not.toMatch(/\b(DROP|TRUNCATE|GRANT|REVOKE|SECURITY DEFINER)\b|DELETE FROM/);
    const altered = [...reading.matchAll(/(?:ALTER|CREATE) TABLE "(\w+)"/g)].map(([, table]) => table);
    expect(new Set(altered)).toEqual(new Set(['knowledge_items', 'embedding_models', 'knowledge_embeddings']));
  });
});

describe('migration dos rascunhos e da aprovação', () => {
  const approval = read('prisma/migrations/20261229120000_knowledge_approval/migration.sql');

  it('só acrescenta colunas e travas nas versões: nada é apagado nem perde permissão', () => {
    expect(approval).not.toMatch(/\b(DROP|TRUNCATE|GRANT|REVOKE|SECURITY DEFINER)\b|DELETE FROM|^UPDATE /m);
    const altered = [...approval.matchAll(/(?:ALTER|CREATE) TABLE "(\w+)"/g)].map(([, table]) => table);
    expect(altered).toEqual(['knowledge_item_versions']);
    const columns = [...approval.matchAll(/ADD COLUMN "(\w+)" (.*),$/gm)].map(([, name, type]) => [name, type]);
    expect(columns).toEqual([
      ['written_by', 'TEXT'],
      ['limit_override_reason', 'TEXT'],
      ['inactivated_by', 'TEXT'],
      ['inactivation_reason', 'TEXT'],
    ]);
  });

  it('o banco recusa a mesma pessoa nos dois papéis, a versão manual sem autor e a inativação sem motivo', () => {
    expect(approval).toContain('lower(btrim("written_by")) <> lower(btrim("approved_by"))');
    expect(approval).toMatch(/NEW\.status = 'approved' AND NEW\.source = 'manual' AND NEW\.written_by IS NULL THEN\s+RAISE/);
    expect(approval).toContain('("inactivated_by" IS NULL) = ("inactivation_reason" IS NULL)');
  });

  it('a trava da versão aprovada continua: só a situação e os dados da inativação podem mudar', () => {
    const allowed = [...approval.matchAll(/- ARRAY\[([^\]]+)\]/g)].map(([, columns]) => columns);
    expect(new Set(allowed)).toEqual(new Set(["'status', 'inactivated_at', 'inactivated_by', 'inactivation_reason'"]));
    expect(allowed).toHaveLength(2);
    expect(approval).toContain('cannot be changed');
  });
});

describe('migration da inativação com limite descumprido', () => {
  const inactivation = read('prisma/migrations/20261230120000_knowledge_inactivation/migration.sql');

  it('só acrescenta as duas colunas de motivo, que nunca vêm juntas nem sem o nome de quem inativou', () => {
    expect(inactivation).not.toMatch(/\b(DROP|TRUNCATE|GRANT|REVOKE|SECURITY DEFINER)\b|DELETE FROM|^UPDATE /m);
    expect(inactivation.match(/(?:ALTER|CREATE) TABLE/g)).toHaveLength(1);
    const columns = [...inactivation.matchAll(/ADD COLUMN "(\w+)"/g)].map(([, name]) => name);
    expect(columns).toEqual(['inactivation_override_reason', 'preview_skip_reason']);
    expect(inactivation).toContain('CHECK ("inactivation_override_reason" IS NULL OR "preview_skip_reason" IS NULL)');
    for (const column of columns) {
      expect(inactivation).toMatch(new RegExp(`"${column}" IS NULL\\s+OR \\("inactivated_by" IS NOT NULL AND btrim\\("${column}"\\) <> ''\\)`));
    }
  });

  it('mantém as travas anteriores: só a situação e os dados da inativação mudam, e a versão manual exige autor', () => {
    const [, allowed] = /ARRAY\[([^\]]+)\]/.exec(inactivation)!;
    expect(allowed.split(',').map((column) => column.trim())).toEqual([
      "'status'",
      "'inactivated_at'",
      "'inactivated_by'",
      "'inactivation_reason'",
      "'inactivation_override_reason'",
      "'preview_skip_reason'",
    ]);
    expect(inactivation).toContain('(to_jsonb(NEW) - inactivation_columns) = (to_jsonb(OLD) - inactivation_columns)');
    expect(inactivation).toMatch(/NEW\.status = 'approved' AND NEW\.source = 'manual' AND NEW\.written_by IS NULL THEN\s+RAISE/);
    expect(inactivation).toContain('cannot be changed');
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
      'scripts/compare-knowledge-base.ts',
      'scripts/knowledge-command.ts',
      'scripts/load-knowledge-base.ts',
      'scripts/manage-knowledge-base.ts',
    ]);
  });

  it('só o comando de rascunhos e aprovação chega às versões que não foram aprovadas', () => {
    const users = sources.filter((path) =>
      /import[^;]*(knowledge-(manage|preview|versions)\.js|KnowledgeVersionRepository)/.test(read(`src/${path}`)),
    );
    expect(users.sort()).toEqual([
      'database/prisma-client.ts',
      'database/prisma-knowledge-version-repository.ts',
      'knowledge/knowledge-manage.ts',
      'knowledge/knowledge-preview.ts',
      'scripts/knowledge-command.ts',
      'scripts/manage-knowledge-base.ts',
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
