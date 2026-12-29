import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RM_QUERIES, RM_TABLES, WRITE_PERMISSIONS, type CatalogQuery } from '../src/rm/query-catalog.js';

// Todas as consultas do RM só leem, e só das tabelas permitidas. Este teste não pode ser afrouxado para uma consulta passar.

const FORBIDDEN_WORDS =
  /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|DROP|ALTER|CREATE|EXEC|EXECUTE|GRANT|REVOKE|DENY|INTO|BULK|BACKUP|RESTORE|OPENROWSET|OPENQUERY|WAITFOR|SET|DECLARE|USE)\b/i;

/** Nomes depois de FROM, JOIN ou APPLY. Um parêntese é subconsulta, e as tabelas dela aparecem no próprio FROM */
const tablesIn = (text: string) =>
  [...text.matchAll(/\b(?:FROM|JOIN|APPLY)\s+(?!\s*\()([^\s(),]+)/gi)].map(([, table]) => table);

const queries = Object.entries<CatalogQuery>(RM_QUERIES);

describe('catálogo de consultas do RM', () => {
  it('tem consultas para conferir', () => {
    expect(queries.map(([name]) => name)).toEqual([
      'accessCheck', 'vacationPeriods', 'benefits', 'payment', 'thirteenthSalary',
    ]);
  });

  it.each(queries)('%s só lê', (_name, { text }) => {
    expect(text).toMatch(/^(SELECT|WITH)\b/);
    expect(text).not.toMatch(FORBIDDEN_WORDS);
    // Um comando só, sem comentário que esconda parte dele
    expect(text).not.toMatch(/;|--|\/\*/);
  });

  it.each(queries)('%s usa só tabelas permitidas, sempre com dbo', (_name, { text }) => {
    const allowed = RM_TABLES.map((table) => `dbo.${table}`);
    for (const table of tablesIn(text)) expect(allowed).toContain(table);
    // Nenhuma citação sem o prefixo, em qualquer lugar do texto
    expect(text).not.toMatch(new RegExp(`(?<!\\bdbo\\.)\\b(${RM_TABLES.join('|')})\\b`));
  });

  it.each(queries)('%s declara exatamente os parâmetros que usa', (_name, { text, parameters }) => {
    const used = new Set([...text.matchAll(/@(\w+)/g)].map(([, name]) => name));
    expect([...used].sort()).toEqual(Object.keys(parameters).sort());
  });

  it('a conferência de acesso cobre todas as tabelas, os papéis e as permissões', () => {
    const { text, parameters } = RM_QUERIES.accessCheck;
    for (const table of RM_TABLES) expect(text).toContain(`'dbo.${table}'`);
    for (const role of ['sysadmin', 'db_owner', 'db_datawriter', 'db_ddladmin']) expect(text).toContain(`'${role}'`);
    expect(Object.keys(parameters)).toHaveLength(WRITE_PERMISSIONS.length);
    expect(WRITE_PERMISSIONS).toEqual(['INSERT', 'UPDATE', 'DELETE', 'ALTER', 'CONTROL']);
  });

  it('cada consulta lê exatamente as tabelas dela, e nenhuma tabela permitida sobra', () => {
    const vacation = ['dbo.PFUFERIAS', 'dbo.PFUFERIASPER', 'dbo.PFFINANC', 'dbo.PFMOVTEMP', 'dbo.PPARAM'];
    const benefits = ['dbo.PFFINANC', 'dbo.PEVENTO'];
    expect(new Set(tablesIn(RM_QUERIES.vacationPeriods.text))).toEqual(new Set(vacation));
    expect(new Set(tablesIn(RM_QUERIES.benefits.text))).toEqual(new Set(benefits));
    const payment = ['dbo.PFUNC', 'dbo.GBANCO', 'dbo.PFFINANC', 'dbo.PEVENTO', 'dbo.PFPERFF'];
    expect(new Set(tablesIn(RM_QUERIES.payment.text))).toEqual(new Set(payment));
    const thirteenthSalary = ['dbo.PFFINANC', 'dbo.PEVENTO', 'dbo.PFPERFF'];
    expect(new Set(tablesIn(RM_QUERIES.thirteenthSalary.text))).toEqual(new Set(thirteenthSalary));
    expect(new Set(RM_TABLES.map((table) => `dbo.${table}`))).toEqual(new Set([...vacation, ...benefits, ...payment]));
  });

  // A PFUNC tem CPF, endereço, agência e conta: coluna nova só com pedido
  it('do cadastro, a consulta de pagamento só usa estas colunas', () => {
    const columns = [...RM_QUERIES.payment.text.matchAll(/\b[FB]\.([A-Z]+)\b/g)].map(([, column]) => column);
    expect([...new Set(columns)].sort()).toEqual([
      'CHAPA', 'CODBANCOPAGTO', 'CODCOLIGADA', 'CODRECEBIMENTO', 'CODTIPO', 'DATAADMISSAO', 'NOME', 'NUMBANCO', 'SALARIO',
    ]);
  });

  it('só rm-connection.ts usa a biblioteca do SQL Server, e da esteira só a camada 4 usa o RM', () => {
    const files = readdirSync(new URL('../src', import.meta.url), { recursive: true, encoding: 'utf8' })
      .map((path) => path.replaceAll('\\', '/'))
      .filter((path) => path.endsWith('.ts') && !path.startsWith('generated/'));
    const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
    expect(files.filter((path) => /(from|import\() ?'mssql'/.test(source(path)))).toEqual(['rm/rm-connection.ts']);
    const users = files.filter((path) => !path.startsWith('rm/') && /'\.{1,2}\/(\.\.\/)*rm\//.test(source(path)));
    expect(users.sort()).toEqual([
      'app.ts',
      'pipeline/layers/layer4-commands.ts',
      'routes/health.ts',
      'scripts/check-rm.ts',
    ]);
  });
});
