import { describe, expect, it, vi } from 'vitest';
import { buildLoggerOptions, isPackageInstalled } from '../src/logger-options.js';

// Formato do log: pino-pretty só fora de produção e com o pacote instalado; true é o log padrão do Fastify, em JSON

describe('buildLoggerOptions', () => {
  it('em produção usa o log em JSON, mesmo com o pino-pretty instalado', () => {
    expect(buildLoggerOptions('production', () => true)).toBe(true);
  });

  it('em desenvolvimento com o pino-pretty instalado usa o log legível', () => {
    const isInstalled = vi.fn(() => true);
    expect(buildLoggerOptions('development', isInstalled)).toEqual({
      transport: {
        target: 'pino-pretty',
        options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
      },
    });
    expect(isInstalled).toHaveBeenCalledWith('pino-pretty');
  });

  it('em desenvolvimento sem o pino-pretty usa o log em JSON', () => {
    expect(buildLoggerOptions('development', () => false)).toBe(true);
  });
});

describe('isPackageInstalled', () => {
  it('reconhece um pacote instalado e um inexistente, sem lançar erro', () => {
    expect(isPackageInstalled('fastify')).toBe(true);
    expect(isPackageInstalled('pacote-que-nao-existe')).toBe(false);
  });
});
