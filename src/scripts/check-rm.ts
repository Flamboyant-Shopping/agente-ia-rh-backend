// Confere a fonte do RM: conexão, banco e se o usuário só lê. Com coligada e chapa, mostra as férias (padrão), os
// benefícios, o pagamento e o cadastro ou o 13º. Com identity, confere a identificação de uma pessoa: pergunta o celular, o
// nascimento e os 3 dígitos do CPF, sem mostrar o que é digitado.
// Só lê, pela mesma fonte da API. Saída: 0 deu certo, 1 falhou ou o usuário pode gravar.
//   servidor: docker compose exec -T agente-rh-api node dist/scripts/check-rm.js [COLIGADA CHAPA [ASSUNTO]]
//             docker compose exec agente-rh-api node dist/scripts/check-rm.js identity (sem -T)
//   desenvolvimento: npm run rm:check -- [COLIGADA CHAPA [ASSUNTO]] ou npm run rm:check -- identity
//   ASSUNTO: vacation, benefits, payment ou thirteenth-salary
import './quiet-dotenv.js';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { env } from '../env.js';
import { createRmSource } from '../rm/create-rm-source.js';
import { runRmCheck } from '../rm/rm-check.js';

/** O readline escreve o que é digitado na saída dele: esta descarta tudo */
const discard = new Writable({ write: (_chunk, _encoding, done) => done() });

async function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  const terminal = createInterface({ input: process.stdin, output: discard, terminal: true });
  terminal.once('SIGINT', () => {
    terminal.close();
    process.exit(1);
  });
  try {
    return await terminal.question('');
  } finally {
    terminal.close();
    process.stdout.write('\n');
  }
}

const source = createRmSource(env);
try {
  const ask = process.stdin.isTTY ? askHidden : undefined;
  process.exitCode = await runRmCheck(process.argv.slice(2), source, console.log, ask);
} catch {
  // Sem o erro: ele poderia citar o servidor ou o usuário
  console.error('O comando parou com um erro inesperado.');
  process.exitCode = 1;
} finally {
  await source.close();
}
