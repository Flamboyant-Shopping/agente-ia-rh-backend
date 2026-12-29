// Confere a fonte do RM: conexão, banco e se o usuário só lê. Com coligada e chapa, mostra as férias (padrão), os
// benefícios, o pagamento e o cadastro ou o 13º.
// Só lê, pela mesma fonte da API. Saída: 0 deu certo, 1 falhou ou o usuário pode gravar.
//   servidor: docker compose exec -T agente-rh-api node dist/scripts/check-rm.js [COLIGADA CHAPA [ASSUNTO]]
//   desenvolvimento: npm run rm:check -- [COLIGADA CHAPA [ASSUNTO]]
//   ASSUNTO: vacation, benefits, payment ou thirteenth-salary
import './quiet-dotenv.js';
import { env } from '../env.js';
import { createRmSource } from '../rm/create-rm-source.js';
import { runRmCheck } from '../rm/rm-check.js';

const source = createRmSource(env);
try {
  process.exitCode = await runRmCheck(process.argv.slice(2), source, console.log);
} catch {
  // Sem o erro: ele poderia citar o servidor ou o usuário
  console.error('O comando parou com um erro inesperado.');
  process.exitCode = 1;
} finally {
  await source.close();
}
