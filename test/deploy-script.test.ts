import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Confere só o texto do script de publicação e dos arquivos da imagem: o efeito é testado no servidor
// (docs/publicacao.md, seções 4 e 11).

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const script = read('scripts/deploy.sh');
/** Sem os comentários */
const code = script.replace(/^\s*#.*$/gm, '');

describe('scripts/deploy.sh', () => {
  it('tem fim de linha LF', () => {
    expect(script).not.toContain('\r');
  });

  it('confere o servidor antes de qualquer outra ação', () => {
    expect(code).toContain('EXPECTED_SERVER=gfl-shf-vm093');
    const main = code.slice(code.indexOf('\nmain() {'));
    const check = main.indexOf('"$EXPECTED_SERVER" ]]');
    expect(check).toBeGreaterThan(-1);
    for (const action of ['cd "$BASE_DIR"', 'flock', 'trap', 'check_package', 'backup.sh']) {
      expect(main.indexOf(action), action).toBeGreaterThan(check);
    }
  });

  it('segue a ordem pedida', () => {
    const main = code.slice(code.indexOf('\nmain() {'));
    const steps = [
      'check_package',
      'scripts/backup.sh',
      'tag_previous_images',
      'swap_directory',
      'build_images',
      'start_containers',
      'wait_until_healthy',
      "begin 'resumo'",
    ].map((step) => main.indexOf(step));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('não para os contêineres nem apaga volumes, e não lê o conteúdo do .env', () => {
    expect(code).not.toMatch(/\bdown\b|docker volume|prune|--volumes/);
    expect(code).not.toMatch(/(cat|grep|source|\.) [^\n]*\/\.env/);
    expect(code).toContain('docker compose config -q >/dev/null 2>&1');
  });

  it('é lido inteiro antes de começar: a última linha chama main e sai', () => {
    expect(script.trimEnd().split('\n').at(-1)).toBe('main "$@"; exit');
  });
});

describe('arquivos da imagem', () => {
  it('o compose passa KNOWLEDGE_SOURCE, com file como padrão', () => {
    expect(read('docker-compose.yml')).toContain('      KNOWLEDGE_SOURCE: ${KNOWLEDGE_SOURCE:-file}');
  });

  it('o compose passa o limite de tempo da base sem o banco, com o mesmo padrão do código', () => {
    expect(read('docker-compose.yml')).toContain('      KNOWLEDGE_COPY_MAX_AGE_HOURS: ${KNOWLEDGE_COPY_MAX_AGE_HOURS:-72}');
    expect(read('src/env.ts')).toContain('.default(72)');
  });

  it('as perguntas da comparação entram na imagem', () => {
    expect(read('Dockerfile')).toContain('COPY test/evaluation/perguntas.json ./test/evaluation/perguntas.json');
    expect(read('.dockerignore')).toContain('!test/evaluation/perguntas.json');
  });
});
