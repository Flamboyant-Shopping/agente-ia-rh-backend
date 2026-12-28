# Imagens da API (estágio api, o padrão) e das migrations do banco (estágio migrations).
# O modelo de embeddings, o .env e as chaves nunca entram aqui: o modelo vem de um volume em /app/.cache e a
# configuração, de variáveis de ambiente na execução.

# Dependências completas, usadas para compilar e para rodar as migrations
FROM node:24-slim AS deps
WORKDIR /app

# O onnxruntime-node baixaria binários de GPU do NuGet; a busca usa só a CPU, que já vem no pacote
ENV ONNXRUNTIME_NODE_INSTALL=skip
# O cliente do Prisma é gerado no npm run build, não na instalação
ENV PRISMA_SKIP_POSTINSTALL_GENERATE=1

# O motor de migrations do Prisma usa o openssl. Vem antes do npm ci, que baixa o binário conforme a versão instalada
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

# Dependências antes do código: a camada só é refeita quando o package-lock.json muda
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# O Prisma ignora em silêncio a falha do download: melhor parar aqui do que na hora de aplicar as migrations
RUN ls node_modules/@prisma/engines/schema-engine-* \
  || (echo "Motor do Prisma ausente: confira o acesso a https://binaries.prisma.sh" >&2 && exit 1)

# Migrations: aplica as pendentes, cria ou atualiza o usuário da API e termina
FROM deps AS migrations
ENV CHECKPOINT_DISABLE=1
COPY prisma ./prisma
# O CLI pode gravar nas próprias pastas
RUN chown -R node:node node_modules/prisma node_modules/@prisma/engines
USER node
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy && exec node prisma/app-user.mjs"]

# Compila o TypeScript e deixa só as dependências de produção
FROM deps AS build
COPY tsconfig.json ./
COPY prisma ./prisma
COPY src ./src
RUN npm run build

# Reinstala do lockfile sem as dependências de desenvolvimento. O @prisma/client cita o CLI e o typescript como
# dependências opcionais, e o npm pode mantê-los: a remoção explícita garante que não cheguem à imagem da API
RUN npm ci --omit=dev --no-audit --no-fund \
  && rm -rf \
    node_modules/.bin/prisma \
    node_modules/prisma \
    node_modules/@prisma/config \
    node_modules/@prisma/engines \
    node_modules/@prisma/engines-version \
    node_modules/@prisma/fetch-engine \
    node_modules/@prisma/get-platform \
    node_modules/typescript

# Confere se o cliente do banco carrega sem o CLI
RUN node -e "Promise.all([import('./dist/generated/prisma/client.js'), import('@prisma/adapter-pg')]).catch((e) => { console.error(e); process.exit(1); })"

# API: só o necessário para executar. Sem openssl: o cliente do banco é todo em JavaScript
FROM node:24-slim AS api
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3333

# Os arquivos ficam com o root: o usuário node lê, mas não altera
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Perguntas fictícias da avaliação, para o comando que compara a base do banco com a do arquivo
COPY test/evaluation/perguntas.json ./test/evaluation/perguntas.json

# .cache recebe o modelo por volume (somente leitura); dados-runtime é a única pasta da API com escrita
RUN mkdir .cache dados-runtime && chown node:node dados-runtime

# uid e gid 1000
USER node

EXPOSE 3333

# A porta só abre depois de carregar o modelo: falhas nos primeiros 120 s não contam
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Direto no node, sem npm: o SIGTERM do docker stop chega à API, que fecha o servidor e salva o estado
CMD ["node", "dist/server.js"]
