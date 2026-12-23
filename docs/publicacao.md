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

O modelo (cerca de 470 MB) vem da pasta `.cache` de uma máquina que já rodou a API. Libere a leitura com `chmod -R a+rX /opt/agente-ia-rh/cache`. As portas 5080 e 5433 precisam estar livres: `ss -ltn | grep -E '5080|5433'` não deve mostrar nada.

O build baixa arquivos do Docker Hub, do npm, do Debian e do Prisma. Confira os dois últimos antes da primeira vez; qualquer resposta HTTP serve, erro de conexão ou de certificado não:

```bash
curl -I http://deb.debian.org
curl -I https://binaries.prisma.sh
```

## 2. Criar o .env

```bash
cp .env.example .env
chmod 600 .env
echo "DB_PASSWORD=$(openssl rand -hex 32)" >> .env        # rode uma vez só
echo "DB_APP_PASSWORD=$(openssl rand -hex 32)" >> .env    # rode uma vez só
nano .env
```

| Variável | Valor |
| --- | --- |
| `DB_PASSWORD` | Obrigatória. Senha do administrador do banco (`agente_rh`), usado só nas migrations. Só letras e números |
| `DB_APP_PASSWORD` | Obrigatória. Senha do usuário da API (`agente_rh_app`), diferente da anterior. Só letras e números |
| `CORS_ORIGIN` | `http://10.0.0.93:5080` |
| `ANTHROPIC_API_KEY` | Chave da Anthropic. Vazia, o sistema usa respostas roteirizadas |
| `LLM_ORCAMENTO_DIARIO_USD` | Gasto máximo por dia com a IA |
| `MODEL_CACHE_DIR` | Acrescente só se o modelo estiver fora de `/opt/agente-ia-rh/cache` |

Se o `.env` já existe, só acrescente a senha que faltar, sem mudar a outra. Faça isso antes de qualquer comando do compose: sem as duas, todos param com erro. Mantenha o restante: o compose já define `HOST`, `PORT`, `NODE_ENV` e `DATABASE_URL`. Nunca envie o `.env` para o git.

Para trocar a `DB_APP_PASSWORD`, mude no `.env` e rode `docker compose up -d`. A `DB_PASSWORD` vale na criação do banco. Para trocar depois, mude primeiro no banco (`docker compose exec agente-rh-db psql -U agente_rh`, comando `\password`), depois no `.env`, e rode `docker compose up -d`.

## 3. Subir, conferir e parar

```bash
docker compose build
docker compose up -d
docker compose ps -a                      # banco, API e front "healthy"; agente-rh-migrate "Exited (0)"
curl http://10.0.0.93:5080/api/health     # confere o front e a API juntos
docker compose logs agente-rh-api | grep database | tail -n 1    # "connection ok" ou "connection restored"
docker compose logs -f agente-rh-api      # log ao vivo (Ctrl+C sai)
docker compose down                       # para; os dados continuam nos volumes
```

Para parar o sistema, use só `docker compose down`, sem nenhuma opção a mais: assim o banco, o gasto do dia e os bloqueios são mantidos. Depois de mudar o `.env`, rode `docker compose up -d`.

O `agente-rh-migrate` atualiza o banco, cria ou atualiza o usuário da API e termina. Se ele falhar, a API não sobe: veja `docker compose logs agente-rh-migrate`.

Se o banco cair, o log mostra `connection failed`, a API continua atendendo e tenta de novo sozinha, com espera de até 1 minuto. Quando ele volta, aparece `connection restored`. Não é preciso reiniciar.

Se a API subir com o banco fora do ar e sem o `estado.json`, o log mostra `Claude is suspended`: o atendimento segue sem a IA, e quem estava bloqueado pode tentar de novo. Quando o banco volta, aparece `Claude is available again`, e os bloqueios voltam a valer.

## 4. Atualizar e voltar

Antes de atualizar, faça um backup do banco (seção 6) e guarde a versão em uso:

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

Isso não desfaz mudanças no banco. Depois, volte também o código das duas pastas, para o próximo build não trazer a versão com problema.

## 5. Confirmar o modelo de busca

O `/api/health` responde mesmo sem o modelo. Confira no log a cada subida:

```bash
docker compose logs agente-rh-api | grep embeddings | tail -n 1
```

- **Carregou:** `Índice de embeddings (Xenova/multilingual-e5-small): ... documentos`.
- **Não carregou:** `running with keyword search only`. O sistema funciona só com a busca por palavras. Confira os quatro arquivos e a permissão de leitura e rode `docker compose restart agente-rh-api`.
- **Nada apareceu:** aguarde um minuto. Se a API estiver reiniciando sem parar, veja o log completo; pode ser falta de memória.

## 6. Backup e restauração do banco

```bash
mkdir -p /opt/agente-ia-rh/backup && chmod 700 /opt/agente-ia-rh/backup
ARQUIVO=/opt/agente-ia-rh/backup/agente_rh_$(date +%F_%H%M).dump
docker compose exec -T agente-rh-db pg_dump -U agente_rh -d agente_rh -Fc > "$ARQUIVO"
ls -lh "$ARQUIVO"    # não pode ter tamanho zero
```

Guarde uma cópia fora do servidor. A restauração **substitui** os dados atuais pelos do arquivo; se falhar, nada muda:

```bash
docker compose stop agente-rh-api
docker compose exec -T agente-rh-db pg_restore -U agente_rh -d agente_rh \
  --clean --if-exists --single-transaction < /opt/agente-ia-rh/backup/NOME_DO_ARQUIVO.dump
docker compose up -d
```

## 7. Acessar o banco pela sua máquina

O banco não fica aberto na rede. No PowerShell da sua máquina, abra o túnel e deixe a janela aberta:

```powershell
ssh -N -L 5433:127.0.0.1:5433 SEU_USUARIO@10.0.0.93
```

No programa de banco (DBeaver, por exemplo), use servidor `localhost`, porta `5433`, banco e usuário `agente_rh` e a `DB_PASSWORD` do servidor. Ctrl+C fecha o túnel.

## 8. Confirmar o usuário da API

Este teste usa a mesma conexão da API e desfaz tudo no final:

```bash
docker compose exec -T agente-rh-api node --input-type=module - <<'EOF'
import pg from 'pg';
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
console.log('usuário:', (await client.query('SELECT current_user')).rows[0].current_user);
for (const sql of ['CREATE TABLE permission_test (id int)', 'CREATE TEMP TABLE permission_test (id int)', 'CREATE EXTENSION hstore', 'CREATE ROLE permission_test']) {
  await client.query('BEGIN');
  await client.query(sql).then(() => console.log('ERRO, permitido:', sql), (e) => console.log('negado:', e.message));
  await client.query('ROLLBACK');
}
await client.end();
EOF
```

O esperado é `usuário: agente_rh_app` e quatro linhas começando com `negado: permission denied`.
