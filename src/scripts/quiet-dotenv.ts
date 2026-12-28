// Sem a linha que o dotenv escreve na saída: ela estragaria o JSON de um comando redirecionado para um arquivo.
// Precisa ser o primeiro import do comando, antes de qualquer um que leia o env.ts.
process.env.DOTENV_CONFIG_QUIET = 'true';
