# Imagem da API. O modelo de embeddings, o .env e as chaves nunca entram aqui: o modelo vem de um volume
# em /app/.cache e a configuração, de variáveis de ambiente na execução.

# Estágio 1: compila o TypeScript e deixa só as dependências de produção
FROM node:24-slim AS build
WORKDIR /app

# O onnxruntime-node baixaria binários de GPU do NuGet; a busca usa só a CPU, que já vem no pacote
ENV ONNXRUNTIME_NODE_INSTALL=skip

# Dependências antes do código: a camada só é refeita quando o package-lock.json muda
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Reinstala do lockfile, agora sem as dependências de desenvolvimento
RUN npm ci --omit=dev --no-audit --no-fund

# Estágio 2: só o necessário para executar
FROM node:24-slim
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3333

# Os arquivos ficam com o root: o usuário node lê, mas não altera
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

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
