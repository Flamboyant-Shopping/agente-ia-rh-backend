import { describe, expect, it } from 'vitest';
import { runRmCheck } from '../src/rm/rm-check.js';
import { RmConnectionError, type SqlServerSettings } from '../src/rm/rm-connection.js';
import { NoRmSource, type RmSource } from '../src/rm/rm-source.js';
import { SimulatedRmSource } from '../src/rm/simulated-source.js';
import { SqlServerRmSource } from '../src/rm/sqlserver-source.js';
import { accessRows, paymentRow, secondInstallmentRow, vacationRow } from './helpers/rm-rows.js';

// Comando rm:check, com a mesma fonte da API e uma conexão falsa

async function check(args: string[], source: RmSource) {
  const lines: string[] = [];
  const exitCode = await runRmCheck(args, source, (line) => void lines.push(line));
  return { exitCode, text: lines.join('\n') };
}

/** Fonte de verdade sobre um banco falso */
function sqlServer({ access = accessRows() as unknown[], vacation = [vacationRow()] as unknown[], connectError = false } = {}) {
  const queries: string[] = [];
  const source = new SqlServerRmSource({} as SqlServerSettings, async () => {
    if (connectError) throw new RmConnectionError('login-failed');
    return {
      run: async (name) => {
        queries.push(name);
        return name === 'accessCheck' ? access : vacation;
      },
      close: async () => {},
    };
  });
  return { source, queries };
}

describe('rm:check', () => {
  it('sem argumentos, mostra o banco e que o usuário só lê, sem consultar férias', async () => {
    const { source, queries } = sqlServer();
    const { exitCode, text } = await check([], source);
    expect(exitCode).toBe(0);
    expect(text).toContain('Banco conectado: BANCO_FICTICIO');
    expect(text).toContain('Usuário: só lê');
    expect(queries).toEqual(['accessCheck']);
  });

  it('com coligada e chapa, mostra os períodos em português', async () => {
    const { exitCode, text } = await check(['99', '00101'], sqlServer({ vacation: [vacationRow({ SALDO: 17.5 })] }).source);
    expect(exitCode).toBe(0);
    expect(text).toContain('Período de 01/12/2025 a 30/11/2026 (completo)');
    expect(text).toContain('Saldo: 17,5');
    expect(text).toContain('Dias a marcar: 5');
  });

  it('valor não calculado nunca aparece como zero', async () => {
    const { text } = await check(['99', '00204'], new SimulatedRmSource());
    expect(text).toContain('Situação do cálculo: não calculado: competência da folha atrasada');
    expect(text).toContain('Saldo: não calculado');
  });

  it('usuário que pode gravar: avisa, não mostra férias e falha', async () => {
    const { source, queries } = sqlServer({ access: accessRows(0) });
    const { exitCode, text } = await check(['99', '00101'], source);
    expect(exitCode).toBe(1);
    expect(text).toContain('PODE GRAVAR');
    expect(text).not.toContain('Período');
    expect(queries).toEqual(['accessCheck']);
  });

  it('sem linhas, diz que nenhum período foi encontrado, e não que a pessoa não existe', async () => {
    const { exitCode, text } = await check(['99', '00101'], sqlServer({ vacation: [] }).source);
    expect(exitCode).toBe(0);
    expect(text).toContain('nenhum período encontrado');
    expect(text).not.toMatch(/pessoa|colaborador|não existe/);
  });

  it('falha de conexão, de conferência ou de consulta sai com 1', async () => {
    expect(await check([], sqlServer({ connectError: true }).source)).toMatchObject({
      exitCode: 1,
      text: expect.stringContaining('FALHA: o banco recusou o acesso'),
    });
    expect((await check([], sqlServer({ access: [] }).source)).exitCode).toBe(1);
    expect((await check(['99', '00208'], new SimulatedRmSource())).exitCode).toBe(1);
  });

  it('com benefits, mostra os benefícios; o seguro de vida só como "consta"', async () => {
    const { exitCode, text } = await check(['99', '00101', 'benefits'], new SimulatedRmSource());
    expect(exitCode).toBe(0);
    expect(text).toContain('Folha de 11/2026\n  Data de pagamento: 30/11/2026');
    expect(text).toContain('Vale alimentação (mercado): R$ 1.222,00');
    expect(text).toContain('Vale refeição (restaurante): sem lançamento');
    expect(text).toContain('Assiduidade: R$ 213,45');
    expect(text).toMatch(/Seguro de vida: consta$/m);
    expect(text).not.toContain('Período de');
  });

  it('benefícios: folha antiga, zerados, nenhum lançamento e RM fora do ar', async () => {
    const benefits = (employeeNumber: string) => check(['99', employeeNumber, 'benefits'], new SimulatedRmSource());
    expect((await benefits('00301')).text).toContain('Folha de 06/2026: antiga demais');
    const zeroed = await benefits('00302');
    expect(zeroed.text).toContain('Assiduidade: R$ 0,00');
    expect(zeroed.text).toContain('Seguro de vida: não consta');
    expect(await benefits('00103')).toMatchObject({ exitCode: 0, text: expect.stringContaining('nenhum lançamento encontrado') });
    expect(await benefits('00208')).toMatchObject({ exitCode: 1, text: expect.stringContaining('FALHA na consulta de benefícios') });
  });

  it('benefícios: usuário que pode gravar não consulta nada', async () => {
    const { source, queries } = sqlServer({ access: accessRows(0) });
    expect((await check(['99', '00101', 'benefits'], source)).exitCode).toBe(1);
    expect(queries).toEqual(['accessCheck']);
  });

  it('com payment, mostra o cadastro e a folha', async () => {
    const { exitCode, text } = await check(['99', '00101', 'payment'], new SimulatedRmSource());
    expect(exitCode).toBe(0);
    expect(text).toContain('Admissão: 01/12/2021\nSalário do cadastro: R$ 2.134,50\nBanco: Banco Fictício de Teste');
    expect(text).toContain('Folha de 11/2026\n  Data de pagamento: 30/11/2026\n  Total de créditos: R$ 2.347,95');
    expect(text).toContain('Valor líquido: R$ 2.073,30\n  INSS: R$ 187,00\n  Imposto de Renda: R$ 0,00');
    expect(text).toContain('Depósito do FGTS: R$ 170,76');
  });

  it('payment: o que não pode ser mostrado nunca aparece como zero', async () => {
    // A fonte confere a idade da folha pelo dia de hoje: a folha é a do mês atual
    const now = new Date();
    const row = paymentRow({
      ANOCOMP: now.getUTCFullYear(), MESCOMP: now.getUTCMonth() + 1,
      CODRECEBIMENTO: 'H', CODTIPO: 'Z', LIQUIDO: 1, INSS: null, BANCO: null,
    });
    const { text } = await check(['99', '00101', 'payment'], sqlServer({ vacation: [row] }).source);
    expect(text).toContain('Salário do cadastro: não mostrado');
    expect(text).toContain('Banco: não informado');
    expect(text).toContain('Totais: não mostrados');
    expect(text).toContain('  INSS: não mostrado');
    expect(text).toContain('Depósito do FGTS: não mostrado');
  });

  it('payment: folha antiga, sem folha, não encontrado e RM fora do ar', async () => {
    const payment = (changes: Record<string, unknown>) =>
      check(['99', '00101', 'payment'], sqlServer({ vacation: [paymentRow(changes)] }).source);
    const stale = await payment({ ANOCOMP: 2020 });
    expect(stale.text).toContain('Folha de 11/2020: antiga demais');
    expect(stale.text).not.toContain('Total de créditos');
    expect((await payment({ ANOCOMP: null, MESCOMP: null, DATA_PAGAMENTO: null })).text).toContain('nenhuma folha paga');
    const simulated = (employeeNumber: string) => check(['99', employeeNumber, 'payment'], new SimulatedRmSource());
    expect(await simulated('00103')).toMatchObject({ exitCode: 0, text: expect.stringContaining('nenhum registro encontrado') });
    expect(await simulated('00208')).toMatchObject({
      exitCode: 1,
      text: expect.stringContaining('FALHA na consulta de pagamento e cadastro'),
    });
  });

  it('com thirteenth-salary, mostra as parcelas; a que falta e a insegura nunca aparecem como zero', async () => {
    const simulated = (employeeNumber: string) => check(['99', employeeNumber, 'thirteenth-salary'], new SimulatedRmSource());
    expect(await simulated('00102')).toMatchObject({
      exitCode: 0,
      text: expect.stringContaining(
        '13º de 2026, valor líquido\n  1ª parcela: R$ 1.444,00, paga em 19/11/2026\n  2ª parcela: R$ 1.208,39, paga em 18/12/2026',
      ),
    });
    expect((await simulated('00101')).text).toContain('2ª parcela: sem pagamento em novembro ou dezembro');
    expect(await simulated('00103')).toMatchObject({ exitCode: 0, text: expect.stringContaining('nenhum pagamento encontrado') });
    expect(await simulated('00208')).toMatchObject({ exitCode: 1, text: expect.stringContaining('FALHA na consulta de 13º') });

    const unsafe = sqlServer({ vacation: [secondInstallmentRow({ LIQUIDO: 1 })] }).source;
    const { text } = await check(['99', '00101', 'thirteenth-salary'], unsafe);
    expect(text).toContain('13º de 2026: não mostrado');
    expect(text).not.toContain('R$');
  });

  it('o terceiro argumento vacation é o mesmo que nenhum', async () => {
    const source = new SimulatedRmSource();
    expect(await check(['99', '00101', 'vacation'], source)).toEqual(await check(['99', '00101'], source));
  });

  it('desligada sai com 1; simulada avisa que não há conexão', async () => {
    expect((await check([], new NoRmSource())).exitCode).toBe(1);
    const { exitCode, text } = await check(['99', '00101'], new SimulatedRmSource());
    expect(exitCode).toBe(0);
    expect(text).toContain('pessoas fictícias, sem conexão');
  });

  it.each([[['99']], [['x', '00101']], [['99', '0'.repeat(17)]], [['99', '00101', 'x']], [['99', '00101', 'benefits', 'x']]])(
    'argumentos inválidos não consultam: %j',
    async (args) => {
      const { source, queries } = sqlServer();
      const { exitCode, text } = await check(args, source);
      expect(exitCode).toBe(1);
      expect(text).toContain('Uso: rm:check');
      expect(queries).toEqual([]);
    },
  );
});
