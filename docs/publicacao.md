# Publicação no servidor de homologação

Endereço: `http://10.0.0.93:5080`. Rode os comandos no servidor, dentro de `/opt/agente-ia-rh/agente-ia-rh-backend`. Eles só mexem neste sistema.

## 1. O que precisa existir

```text
/opt/agente-ia-rh/
  agente-ia-rh-backend/     código da API, com o docker-compose.yml e o .env
  agente-ia-rh-frontend/    código do front
  cache/Xenova/multilingual-e5-small/
    config.json  tokenizer.json  tokenizer_config.json  onnx/model.onnx
```

O modelo (cerca de 470 MB) vem da pasta `.cache` de uma máquina que já rodou a API. Libere a leitura com `chmod -R a+rX /opt/agente-ia-rh/cache`. A porta 5080 precisa estar livre: `ss -ltn | grep 5080` não deve mostrar nada.

## 2. Criar o .env

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

| Variável | Valor |
| --- | --- |
| `CORS_ORIGIN` | `http://10.0.0.93:5080` |
| `ANTHROPIC_API_KEY` | Chave da Anthropic. Vazia, o sistema usa respostas roteirizadas |
| `LLM_ORCAMENTO_DIARIO_USD` | Gasto máximo por dia com a IA |
| `MODEL_CACHE_DIR` | Acrescente só se o modelo estiver fora de `/opt/agente-ia-rh/cache` |

Mantenha o restante. O compose já define `HOST`, `PORT` e `NODE_ENV`. Nunca envie o `.env` para o git.

## 3. Subir, conferir e parar

```bash
docker compose build
docker compose up -d
docker compose ps                         # os dois serviços devem ficar "healthy"
curl http://10.0.0.93:5080/api/health     # confere o front e a API juntos
docker compose logs -f agente-rh-api      # log ao vivo (Ctrl+C sai)
docker compose down                       # para; o estado salvo continua no volume
```

Não use `docker compose down -v`: ele apaga o gasto do dia e os bloqueios. Depois de mudar o `.env`, rode `docker compose up -d`.

## 4. Atualizar e voltar

Antes de atualizar, guarde a versão em uso:

```bash
docker tag agente-rh-api:latest agente-rh-api:anterior
docker tag agente-rh:latest agente-rh:anterior
```

Atualize o código das duas pastas, sem apagar o `.env`, e rode `docker compose build` e `docker compose up -d`. Se o build falhar, a versão atual continua no ar.

Para voltar à anterior, sem compilar de novo:

```bash
docker tag agente-rh-api:anterior agente-rh-api:latest
docker tag agente-rh:anterior agente-rh:latest
docker compose up -d --no-build
```

Depois, volte também o código das duas pastas, para o próximo build não trazer a versão com problema.

## 5. Confirmar o modelo de busca

O `/api/health` responde mesmo sem o modelo. Confira no log a cada subida:

```bash
docker compose logs agente-rh-api | grep embeddings | tail -n 1
```

- **Carregou:** `Índice de embeddings (Xenova/multilingual-e5-small): ... documentos`.
- **Não carregou:** `running with keyword search only`. O sistema funciona só com a busca por palavras. Confira os quatro arquivos e a permissão de leitura e rode `docker compose restart agente-rh-api`.
- **Nada apareceu:** aguarde um minuto. Se a API estiver reiniciando sem parar, veja o log completo; pode ser falta de memória.
