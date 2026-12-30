import 'dotenv/config';
import { z } from 'zod';

/** Vazia ou só com espaços vale como ausente */
const blankAsMissing = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

const optionalText = z.preprocess(blankAsMissing, z.string().optional());

const booleanText = (defaultValue: 'true' | 'false') =>
  z.preprocess(
    blankAsMissing,
    z
      .enum(['true', 'false'])
      .default(defaultValue)
      .transform((value) => value === 'true'),
  );

/** Obrigatórias só com RM_SOURCE=sqlserver */
const RM_DATABASE_VARIABLES = ['RM_DB_HOST', 'RM_DB_NAME', 'RM_DB_USER', 'RM_DB_PASSWORD'] as const;

// Esquema das variáveis de ambiente aceitas pela API (exportado para o teste que compara com o .env.example)
export const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3333),
  HOST: z.string().min(1).default('127.0.0.1'),
  // Aceita várias origens separadas por vírgula
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:5173')
    .transform((valor) =>
      valor
        .split(',')
        .map((origem) => origem.trim())
        .filter(Boolean),
    ),
  // Opcional: string vazia é tratada como ausente
  ANTHROPIC_API_KEY: z.preprocess(
    (valor) => (typeof valor === 'string' && valor.trim() === '' ? undefined : valor),
    z.string().optional(),
  ),
  ANTHROPIC_MODEL: z.string().min(1).default('claude-haiku-5-5'),
  // Limites da chamada ao Claude (camada 7)
  // 800: respostas com telefones e canais passam de 400 tokens e a chamada da ferramenta era cortada (avaliação de ponta a ponta)
  LLM_MAX_TOKENS: z.coerce.number().int().positive().default(800),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  LLM_LIMITE_POR_MINUTO: z.coerce.number().int().positive().default(20),
  // US$ por milhão de tokens, só para calcular custo (Claude Haiku 5.5, conferidos em 21/10/2026)
  LLM_PRECO_ENTRADA_USD_MTOK: z.coerce.number().min(0).default(0.1),
  LLM_PRECO_SAIDA_USD_MTOK: z.coerce.number().min(0).default(0.5),
  LLM_PRECO_CACHE_LEITURA_USD_MTOK: z.coerce.number().min(0).default(0.01),
  LLM_PRECO_CACHE_ESCRITA_USD_MTOK: z.coerce.number().min(0).default(0.125),
  // Gasto máximo por dia com o Claude (fuso America/Sao_Paulo); ao atingir, usa o roteirizado
  LLM_ORCAMENTO_DIARIO_USD: z.coerce.number().min(0).default(0.5),
  // Limiares de similaridade da esteira (camadas 6 e 7)
  LIMIAR_APROVADA: z.coerce.number().min(0).max(1).default(0.55),
  LIMIAR_GERADA: z.coerce.number().min(0).max(1).default(0.25),
  // Busca da esteira: tfidf (lexical), embeddings (semântica, LangChain + Transformers.js local) ou hibrido (os dois, por RRF)
  RETRIEVER: z.enum(['tfidf', 'embeddings', 'hibrido']).default('hibrido'),
  EMBEDDINGS_MODELO: z.string().min(1).default('Xenova/multilingual-e5-small'),
  // Limiares na escala dos embeddings (o cosseno do e5 fica entre 0,85 e 0,96), escolhidos pela avaliação da busca
  LIMIAR_APROVADA_EMB: z.coerce.number().min(0).max(1).default(0.95),
  LIMIAR_GERADA_EMB: z.coerce.number().min(0).max(1).default(0.89),
  // Trechos da camada 7: os 3 primeiros relevantes e os seguintes a até MARGEM_TRECHOS do 1º, até MAX_TRECHOS
  MARGEM_TRECHOS: z.coerce.number().min(0).max(1).default(0.05),
  MAX_TRECHOS: z.coerce.number().int().min(3).default(5),
  // Minutos de bloqueio do perfil depois de 3 confirmações erradas
  BLOQUEIO_MINUTOS: z.coerce.number().positive().default(30),
  // Mensagens por minuto de cada perfil na esteira do bot (as do modo atendente não contam)
  LIMITE_POR_MINUTO: z.coerce.number().int().positive().default(20),
  // Arquivo do estado que sobrevive ao reinício (gasto do dia e bloqueios); a pasta fica fora do git
  ESTADO_ARQUIVO: z.string().min(1).default('./dados-runtime/estado.json'),
  // PostgreSQL do agente. Opcional: vazia ou ausente, a API roda sem banco
  DATABASE_URL: z.preprocess(
    (valor) => (typeof valor === 'string' && valor.trim() === '' ? undefined : valor),
    z.string().optional(),
  ),
  // De onde vêm os itens da base: file (base.json) ou database (src/knowledge/knowledge-sync.ts). Vazia vale file
  KNOWLEDGE_SOURCE: z.preprocess(
    (valor) => (typeof valor === 'string' && valor.trim() === '' ? undefined : valor),
    z.enum(['file', 'database']).default('file'),
  ),
  // Com database: horas em que a base continua valendo sem confirmação do banco. Depois, "sem informação" até ele voltar
  KNOWLEDGE_COPY_MAX_AGE_HOURS: z.preprocess(
    (valor) => (typeof valor === 'string' && valor.trim() === '' ? undefined : valor),
    z.coerce.number().positive().default(72),
  ),
  // Conversa retomada do banco: com a última mensagem mais antiga que isto, o colaborador confirma os dados de novo
  VERIFICATION_TTL_MINUTES: z.coerce.number().positive().default(30),
  // Exclusão por prazo. Conferidas em src/retention/policy.ts, e não aqui: um valor ausente ou errado para a exclusão,
  // não a API
  RETENTION_MODE: z.string().optional(),
  RETENTION_CONVERSATIONS_DAYS: z.string().optional(),
  RETENTION_GAPS_DAYS: z.string().optional(),
  RETENTION_ALERTS_DAYS: z.string().optional(),
  RETENTION_ATTEMPTS_DAYS: z.string().optional(),
  RETENTION_LLM_USAGE_DAYS: z.string().optional(),
  // TOTVS RM, só para leitura (src/rm/): none (desligado), simulated (pessoas fictícias) ou sqlserver
  RM_SOURCE: z.preprocess(blankAsMissing, z.enum(['none', 'simulated', 'sqlserver']).default('none')),
  RM_DB_HOST: optionalText,
  RM_DB_PORT: z.preprocess(blankAsMissing, z.coerce.number().int().min(1).max(65535).default(1433)),
  RM_DB_NAME: optionalText,
  RM_DB_USER: optionalText,
  RM_DB_PASSWORD: optionalText,
  RM_DB_ENCRYPT: booleanText('true'),
  // true aceita qualquer certificado: a conexão é cifrada, mas não confirma que o servidor é o certo
  RM_DB_TRUST_SERVER_CERTIFICATE: booleanText('false'),
  // Tempo máximo para abrir a conexão e para cada consulta
  RM_TIMEOUT_MS: z.preprocess(blankAsMissing, z.coerce.number().int().positive().default(5000)),
  // Com a identificação pelo RM: horas até pedir a confirmação de novo. Com none e sqlserver, vale VERIFICATION_TTL_MINUTES
  RM_VERIFICATION_TTL_HOURS: z.preprocess(blankAsMissing, z.coerce.number().positive().max(168).default(24)),
  // Minutos em que a confirmação vale para os dados ligados ao salário, mesmo dentro do prazo acima
  RM_SALARY_VERIFICATION_TTL_MINUTES: z.preprocess(blankAsMissing, z.coerce.number().positive().max(1440).default(30)),
  // Chave dos identificadores gravados no lugar do telefone. Conferida ao subir a API (security/identity.ts), e não aqui:
  // os comandos, como o rm:check, não dependem dela
  IDENTITY_SECRET: optionalText,
  NODE_ENV: z.string().default('development'),
}).superRefine((values, context) => {
  if (values.RM_SOURCE !== 'sqlserver') return;
  for (const name of RM_DATABASE_VARIABLES) {
    if (values[name] === undefined) {
      context.addIssue({ code: 'custom', path: [name], message: 'obrigatória com RM_SOURCE=sqlserver' });
    }
  }
});

const resultado = envSchema.safeParse(process.env);

if (!resultado.success) {
  console.error('Variáveis de ambiente inválidas:', z.flattenError(resultado.error).fieldErrors);
  process.exit(1);
}

export const env = resultado.data;
