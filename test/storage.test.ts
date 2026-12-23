import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { FileStateStorage } from '../src/storage/file-storage.js';
import type { StateStorage } from '../src/storage/storage.js';
import { RuntimeState } from '../src/storage/runtime-state.js';
import { findEmployee } from '../src/data/loader.js';
import type { RegisteredEmployee } from '../src/domain/types.js';
import { isLocked, clearEmployeeControl, recordFailedAttempt } from '../src/pipeline/employee-control.js';
import { DailyBudget } from '../src/pipeline/budget.js';

// Estado que sobrevive ao reinício: cada "instância" é um RuntimeState novo, com a memória zerada, lendo o mesmo arquivo

// 28/10/2026 12:00 em Brasília (15:00 UTC)
const MEIO_DIA = new Date('2026-10-28T15:00:00Z');
const MINUTO = 60 * 1000;

let pasta: string;
let caminho: string;
let aviso: ReturnType<typeof vi.fn<(mensagem: string) => void>>;
let instancia: RuntimeState | undefined;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: MEIO_DIA });
  pasta = await mkdtemp(join(tmpdir(), 'estado-'));
  caminho = join(pasta, 'dados-runtime', 'estado.json');
  aviso = vi.fn<(mensagem: string) => void>();
  clearEmployeeControl();
});

afterEach(async () => {
  instancia?.shutdown();
  instancia = undefined;
  clearEmployeeControl();
  vi.useRealTimers();
  await rm(pasta, { recursive: true, force: true });
});

/** Sobe uma "instância": memória do controle zerada, orçamento novo, estado lido do arquivo */
async function subir(armazenamento: StateStorage = new FileStateStorage(caminho, { warn: aviso })) {
  instancia?.shutdown();
  clearEmployeeControl();
  const orcamento = new DailyBudget(1);
  instancia = new RuntimeState(armazenamento, orcamento, { warn: aviso });
  await instancia.load();
  return { orcamento, estado: instancia };
}

/** Para a instância depois da última gravação, como o servidor ao fechar */
async function derrubar() {
  await instancia?.waitForWrites();
  instancia?.shutdown();
  instancia = undefined;
}

/** Grava um arquivo de estado à mão (criando a pasta), como se viesse de uma execução anterior */
async function escrever(conteudo: string) {
  await mkdir(dirname(caminho), { recursive: true });
  await writeFile(caminho, conteudo, 'utf8');
}

describe('reinício do servidor', () => {
  it('bloqueio, tentativas e gasto do dia continuam na nova instância', async () => {
    const primeira = await subir();
    for (let i = 0; i < 3; i++) recordFailedAttempt('bruno');
    recordFailedAttempt('carla');
    primeira.orcamento.add(0.2);
    primeira.orcamento.add(0.15);
    await derrubar();

    const segunda = await subir();
    expect(isLocked('bruno')).toBe(true);
    expect(recordFailedAttempt('carla')).toBe(1);
    expect(segunda.orcamento.spentTodayUsd()).toBeCloseTo(0.35, 10);
    expect(aviso).not.toHaveBeenCalled();
  });

  it('gravação atômica: no fim só fica o estado.json, sem o .tmp, com o snapshot mais recente', async () => {
    const { orcamento } = await subir();
    for (let i = 0; i < 20; i++) orcamento.add(0.01);
    await derrubar();

    expect(await readdir(join(pasta, 'dados-runtime'))).toEqual(['estado.json']);
    const salvo = JSON.parse(await readFile(caminho, 'utf8'));
    expect(salvo.orcamento).toEqual({ dia: '2026-10-28', gastoUsd: expect.closeTo(0.2, 10) });
  });

  it('pelo app: 3 confirmações erradas, fecha e sobe de novo, e o perfil continua bloqueado', async () => {
    const bruno = findEmployee('bruno') as RegisteredEmployee;
    const armazenamento = new FileStateStorage(caminho, { warn: aviso });
    const enviar = (app: Awaited<ReturnType<typeof buildApp>>, mensagem: string, sessaoId?: string) =>
      app.inject({ method: 'POST', url: '/api/chat', payload: { perfilId: bruno.id, mensagem, sessaoId } });

    const app1 = await buildApp({ logger: false, armazenamento });
    const { sessaoId } = (await enviar(app1, 'oi')).json();
    for (const tentativa of ['01/01/2000, 999', '02/01/2000, 999', '03/01/2000, 999']) {
      await enviar(app1, tentativa, sessaoId);
    }
    await app1.close();
    clearEmployeeControl();

    const app2 = await buildApp({ logger: false, armazenamento });
    const resposta = (await enviar(app2, 'oi')).json();
    expect(resposta.estadoSessao).toBe('bloqueado');
    await app2.close();
  });
});

describe('carga do arquivo', () => {
  it('arquivo ausente: estado vazio, sem aviso', async () => {
    const { orcamento } = await subir();
    expect(isLocked('bruno')).toBe(false);
    expect(orcamento.spentTodayUsd()).toBe(0);
    expect(aviso).not.toHaveBeenCalled();
  });

  it('arquivo corrompido: sobe vazio, avisa e guarda só a cópia mais recente em .corrompido', async () => {
    await escrever('{ruim');
    const { orcamento } = await subir();
    expect(orcamento.spentTodayUsd()).toBe(0);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining('JSON inválido'));
    expect(await readFile(`${caminho}.corrompido`, 'utf8')).toBe('{ruim');

    await escrever('{pior');
    await subir();
    expect(await readFile(`${caminho}.corrompido`, 'utf8')).toBe('{pior');
    expect((await readdir(join(pasta, 'dados-runtime'))).filter((nome) => nome.includes('corrompido'))).toHaveLength(1);
  });

  it('JSON fora do formato: sobe vazio e avisa', async () => {
    await writeFile(join(pasta, 'formato.json'), JSON.stringify({ perfis: { bruno: { tentativasErradas: -1 } } }));
    await subir(new FileStateStorage(join(pasta, 'formato.json'), { warn: aviso }));
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining('fora do formato'));
  });

  it('bloqueio vencido é descartado: o perfil volta com as tentativas zeradas', async () => {
    const salvo = { perfis: { bruno: { tentativasErradas: 3, bloqueadoAte: MEIO_DIA.getTime() - MINUTO } } };
    await escrever(JSON.stringify(salvo));
    await subir();
    expect(isLocked('bruno')).toBe(false);
    expect(recordFailedAttempt('bruno')).toBe(2);
  });

  it('bloqueio que vence depois do reinício: continua até o horário e depois libera', async () => {
    await subir();
    for (let i = 0; i < 3; i++) recordFailedAttempt('bruno');
    await derrubar();
    vi.setSystemTime(MEIO_DIA.getTime() + 29 * MINUTO);
    await subir();
    expect(isLocked('bruno')).toBe(true);
    vi.setSystemTime(MEIO_DIA.getTime() + 31 * MINUTO);
    expect(isLocked('bruno')).toBe(false);
  });

  it('gasto de um dia anterior é descartado', async () => {
    await escrever(JSON.stringify({ orcamento: { dia: '2026-10-27', gastoUsd: 0.4 }, perfis: {} }));
    const { orcamento } = await subir();
    expect(orcamento.spentTodayUsd()).toBe(0);
  });
});

describe('virada de dia no fuso de São Paulo', () => {
  it('às 22:00 de Brasília o UTC já é o dia seguinte, mas o gasto salvo no mesmo dia de São Paulo continua', async () => {
    vi.setSystemTime(new Date('2026-10-29T01:00:00Z')); // 28/10 22:00 em Brasília
    const primeira = await subir();
    primeira.orcamento.add(0.3);
    await derrubar();

    const segunda = await subir();
    expect(JSON.parse(await readFile(caminho, 'utf8')).orcamento.dia).toBe('2026-10-28');
    expect(segunda.orcamento.spentTodayUsd()).toBeCloseTo(0.3, 10);
  });

  it('à meia-noite de Brasília (03:00 UTC) o gasto zera, inclusive depois de reiniciar', async () => {
    vi.setSystemTime(new Date('2026-10-29T02:59:00Z')); // 28/10 23:59
    const primeira = await subir();
    primeira.orcamento.add(0.3);
    await derrubar();

    vi.setSystemTime(new Date('2026-10-29T03:00:00Z')); // 29/10 00:00
    const segunda = await subir();
    expect(segunda.orcamento.spentTodayUsd()).toBe(0);
  });
});

describe('falha ao gravar', () => {
  it('não derruba a esteira: avisa no log e a memória continua valendo', async () => {
    const quebrado: StateStorage = {
      load: async () => ({ perfis: {} }),
      save: async () => {
        throw new Error('disco cheio');
      },
    };
    const { orcamento, estado } = await subir(quebrado);
    orcamento.add(0.1);
    await estado.waitForWrites();
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining('disco cheio'));
    expect(orcamento.spentTodayUsd()).toBeCloseTo(0.1, 10);
  });
});
