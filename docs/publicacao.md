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
| `RETENTION_*` | Exclusão por prazo (seção 9). São seis; se faltar alguma, a API sobe e não exclui nada |
| `KNOWLEDGE_SOURCE` | `database`: itens aprovados no banco, a fonte oficial (seção 11). `file` (padrão, também se faltar): `base.json` da imagem, só para emergência |
| `KNOWLEDGE_COPY_MAX_AGE_HOURS` | Horas em que a base vale sem confirmação do banco. Se faltar, 72 |
| `RM_*` | TOTVS RM, só para leitura (seção 13). Se faltarem, fica desligado |
| `IDENTITY_SECRET` | Obrigatória com `RM_SOURCE=simulated`. Gere como na seção 13, antes de publicar |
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

### API: scripts/deploy.sh

**1. Gerar o pacote** na sua máquina, no PowerShell, dentro da pasta do back-end e com tudo commitado. Só o que está no commit entra; o `.env` fica de fora:

```powershell
git -c core.autocrlf=false -c core.eol=lf archive --format=tar.gz -o ..\back.tar.gz HEAD
scp ..\back.tar.gz SEU_USUARIO@10.0.0.93:/opt/agente-ia-rh/back.tar.gz
```

**2. Publicar**, no servidor, com o usuário que roda os comandos do Docker. O script sai do próprio pacote:

```bash
tar -xzOf /opt/agente-ia-rh/back.tar.gz scripts/deploy.sh > /opt/agente-ia-rh/deploy.sh && bash /opt/agente-ia-rh/deploy.sh
```

O script só roda no `gfl-shf-vm093`; em outro servidor, para antes de tudo e mostra o nome. Ele confere o pacote e mostra o commit, faz o backup do banco, marca a imagem que está no ar, troca a pasta mantendo o `.env`, valida o compose, compila, sobe e espera até 5 minutos pela API. Ele não altera o front.

- **Falha antes da subida:** a pasta e as imagens anteriores são devolvidas, e a versão atual continua no ar.
- **API não ficou saudável:** ele mostra os últimos logs e o comando para voltar. Nada é desfeito sozinho.
- **Pasta anterior:** fica em `agente-ia-rh-backend.anterior`. Se a versão substituída não estava saudável, fica em `agente-ia-rh-backend.com-falha`, e a `.anterior` continua sendo a última boa.
- **`uma publicação foi interrompida no meio`:** a máquina caiu durante a troca. A pasta anterior está no caminho mostrado; devolva-a antes de repetir.

**Voltar à versão anterior**, sem compilar de novo:

```bash
cd /opt/agente-ia-rh && rm -rf agente-ia-rh-backend.com-falha \
  && mv agente-ia-rh-backend agente-ia-rh-backend.com-falha && mv agente-ia-rh-backend.anterior agente-ia-rh-backend \
  && docker tag agente-rh-api:anterior agente-rh-api:latest \
  && cd agente-ia-rh-backend && docker compose up -d --no-build --no-deps agente-rh-api
```

Isso não desfaz mudanças no banco. O `.env` que volta é o da pasta anterior: refaça nele o que tiver mudado depois da publicação.

### Front

Guarde a imagem em uso, atualize a pasta do front, compile e suba:

```bash
docker tag agente-rh:latest agente-rh:anterior
docker compose build agente-rh && docker compose up -d
```

Para voltar: `docker tag agente-rh:anterior agente-rh:latest && docker compose up -d --no-build`. Volte também o código da pasta.

## 5. Confirmar o modelo de busca

O `/api/health` responde mesmo sem o modelo. Confira no log a cada subida:

```bash
docker compose logs agente-rh-api | grep embeddings | tail -n 1
```

- **Carregou:** `Índice de embeddings (Xenova/multilingual-e5-small): ... documentos`.
- **Não carregou:** `running with keyword search only`. O sistema funciona só com a busca por palavras. Confira os quatro arquivos e a permissão de leitura e rode `docker compose restart agente-rh-api`.
- **Nada apareceu:** aguarde um minuto. Se a API estiver reiniciando sem parar, veja o log completo; pode ser falta de memória.

## 6. Backup e restauração do banco

O `scripts/backup.sh` gera `/opt/agente-ia-rh/backup/agente-rh-DATA_HORA.sql.gz`, legível só pelo dono, e confere se o arquivo está íntegro. Só depois apaga os `agente-rh-*.sql.gz` com mais de 30 dias, sempre mantendo os 3 mais recentes. Se algo falhar, ele para com erro e não apaga nada. Não usa senha nem lê o `.env`.

**Instalar e testar.** Use o usuário que roda os comandos do Docker neste servidor, sem `sudo`:

```bash
bash /opt/agente-ia-rh/agente-ia-rh-backend/scripts/backup.sh; echo "saída: $?"    # esperado: "created ..." e saída 0
ls -lh /opt/agente-ia-rh/backup    # arquivos com permissão -rw-------
```

Se aparecer `$'\r': command not found`, o arquivo está com fim de linha do Windows. Baixe de novo pelo git.

**Agendar às 2h, antes da exclusão das 3h.** Veja o fuso do servidor com `timedatectl`. Rode `crontab -e` e acrescente uma linha:

```text
0 2 * * * /bin/bash /opt/agente-ia-rh/agente-ia-rh-backend/scripts/backup.sh >> /opt/agente-ia-rh/backup/backup.log 2>&1
```

Se o servidor estiver em UTC, troque `0 2` por `0 5`, que é 2h em Brasília. No dia seguinte, confira com `tail /opt/agente-ia-rh/backup/backup.log`. A exclusão não sabe se o backup falhou: confira esse log de tempos em tempos.

**Testar a restauração** em um banco separado, sem tocar no atual:

```bash
ARQUIVO=/opt/agente-ia-rh/backup/NOME_DO_ARQUIVO.sql.gz
docker compose exec -T agente-rh-db createdb -U agente_rh agente_rh_restore_test
gzip -t "$ARQUIVO" && gunzip -c "$ARQUIVO" | docker compose exec -T agente-rh-db \
  psql -X -q -U agente_rh -d agente_rh_restore_test -v ON_ERROR_STOP=1 --single-transaction > /dev/null
docker compose exec -T agente-rh-db psql -U agente_rh -d agente_rh_restore_test -c 'SELECT count(*) FROM conversations'
docker compose exec -T agente-rh-db dropdb -U agente_rh agente_rh_restore_test
```

**Restaurar.** Os dados atuais são **substituídos** pelos do arquivo; se falhar, nada muda:

```bash
ARQUIVO=/opt/agente-ia-rh/backup/NOME_DO_ARQUIVO.sql.gz
docker compose stop agente-rh-api
gzip -t "$ARQUIVO" && gunzip -c "$ARQUIVO" | docker compose exec -T agente-rh-db \
  psql -X -q -U agente_rh -d agente_rh -v ON_ERROR_STOP=1 --single-transaction > /dev/null
docker compose up -d
```

Em um servidor novo, rode `docker compose up -d` uma vez antes de restaurar, para criar o usuário da API. O que já venceu e voltar com o backup sai na próxima execução da exclusão.

Os backups antigos (`agente_rh_*.dump`) e as cópias fora do servidor não são apagados pelo script. Eles também têm conversas: apague à mão os que passarem de 30 dias.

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

## 9. Exclusão por prazo

A API exclui os dados vencidos uma vez por dia, a partir das 3h de Brasília. Se ela ou o banco estiverem fora do ar, a exclusão roda assim que os dois voltarem. Variáveis no `.env`:

```text
RETENTION_MODE=simulate
RETENTION_CONVERSATIONS_DAYS=90
RETENTION_GAPS_DAYS=180
RETENTION_ALERTS_DAYS=180
RETENTION_ATTEMPTS_DAYS=30
RETENTION_LLM_USAGE_DAYS=365
```

- **Modos:** `off` desliga, `simulate` só conta e `delete` exclui.
- **Prazos:** provisórios, até a decisão do RH e do jurídico. O mínimo é 30 dias (7 para as tentativas).
- **Valor ausente ou inválido:** nada é excluído em nenhuma tabela, e o log mostra `missing or invalid configuration`.
- **Conferir:** `docker compose logs agente-rh-api | grep retention` mostra as quantidades. No `/api/health`, o campo `retention` traz o modo, a última execução concluída desde a subida da API e se houve falha ou configuração inválida.

### Testar sem esperar as 3h

A exclusão roda logo que a API sobe, se já passou das 3h e ela ainda não rodou desde a subida. Faça o teste depois das 3h de Brasília.

**1.** Com a versão nova já no ar (seção 4), faça um backup (seção 6) e deixe as seis variáveis no `.env` como acima, em `simulate`.

**2.** Crie os registros fictícios antigos:

```bash
docker compose exec -T agente-rh-db psql -X -U agente_rh -d agente_rh -v ON_ERROR_STOP=1 --single-transaction <<'EOF'
-- 1: vencida; 2: vencida e com atendente; 3: antiga, mas usada há 5 dias
INSERT INTO conversations (id, employee_id, channel, status, state, summary, created_at, last_message_at)
SELECT id::uuid, 'teste-retencao', 'simulator', status::conversation_status,
  '{"version":1,"sessionState":"verified","verificationRequested":true,"needsReverification":false,"returnToHumanAgent":false,"consecutiveUncertain":0,"pendingQuestions":[],"history":[{"question":"texto antigo","replies":["resposta"]}],"memory":[]}'::jsonb,
  'resumo antigo', now() - interval '100 days', now() - age::interval
FROM (VALUES
  ('00000000-0000-4000-8000-000000000001', 'closed', '100 days'),
  ('00000000-0000-4000-8000-000000000002', 'human_agent', '100 days'),
  ('00000000-0000-4000-8000-000000000003', 'bot', '5 days')) AS t (id, status, age);

INSERT INTO messages (id, conversation_id, author, text, created_at)
SELECT id::uuid, conversation_id::uuid, 'employee', 'mensagem fictícia', now() - age::interval
FROM (VALUES
  ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', '101 days'),
  ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000001', '100 days'),
  ('00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000002', '100 days'),
  ('00000000-0000-4000-8000-000000000014', '00000000-0000-4000-8000-000000000003', '100 days'),
  ('00000000-0000-4000-8000-000000000015', '00000000-0000-4000-8000-000000000003', '5 days')) AS t (id, conversation_id, age);

INSERT INTO gaps (id, employee_id, question, created_at) VALUES
  ('00000000-0000-4000-8000-000000000021', 'teste-retencao', 'lacuna fictícia vencida', now() - interval '200 days'),
  ('00000000-0000-4000-8000-000000000022', 'teste-retencao', 'lacuna fictícia no prazo', now() - interval '100 days');

INSERT INTO alerts (id, conversation_id, message_id, employee_id, type, created_at) VALUES
  ('00000000-0000-4000-8000-000000000031', NULL, NULL, 'teste-retencao', 'bypass', now() - interval '200 days'),
  ('00000000-0000-4000-8000-000000000032', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000012',
   'teste-retencao', 'bypass', now() - interval '100 days');

INSERT INTO identification_attempts (employee_id, failed_attempts, locked_until, updated_at) VALUES
  ('teste-retencao', 2, NULL, now() - interval '40 days'),
  ('teste-bloqueado', 3, now() + interval '1 hour', now() - interval '40 days');

INSERT INTO llm_usage (id, kind, model, cost_usd, day, created_at) VALUES
  ('00000000-0000-4000-8000-000000000041', 'answer', 'teste', 0.001, current_date - 400, now() - interval '400 days');
EOF
```

**3.** Suba a API com a configuração nova e veja a simulação. Se o `.env` não mudou, use `docker compose restart agente-rh-api`:

```bash
docker compose up -d
docker compose logs agente-rh-api | grep retention
curl http://10.0.0.93:5080/api/health
```

Esperado, se não houver outros dados vencidos: `mode` simulate, `attempts` 1, `gaps` 1, `alerts` 1, `llmUsage` 1, `clearedContexts` 1, `messages` 4 e `conversations` 2.

**4.** Confirme que nada mudou no banco:

```bash
docker compose exec -T agente-rh-db psql -X -U agente_rh -d agente_rh <<'EOF'
SELECT (SELECT count(*) FROM conversations WHERE employee_id = 'teste-retencao') AS conversations,
  (SELECT count(*) FROM messages WHERE id::text LIKE '00000000-0000-4000-8000-%') AS messages,
  (SELECT count(*) FROM gaps WHERE employee_id = 'teste-retencao') AS gaps,
  (SELECT count(*) FROM alerts WHERE employee_id = 'teste-retencao') AS alerts,
  (SELECT count(*) FROM identification_attempts WHERE employee_id LIKE 'teste-%') AS attempts,
  (SELECT count(*) FROM llm_usage WHERE model = 'teste') AS llm_usage;
SELECT status, summary, state->'history' AS history FROM conversations WHERE employee_id = 'teste-retencao';
SELECT message_id FROM alerts WHERE employee_id = 'teste-retencao';
EOF
```

Esperado: 3, 5, 2, 2, 2 e 1.

**5.** Troque para `RETENTION_MODE=delete` no `.env` e repita o passo 3. O log mostra as mesmas quantidades, com `mode` delete.

**6.** Repita a consulta do passo 4. Esperado: 1, 1, 1, 1, 1 e 0. A conversa que ficou está com `summary` vazio e `history` `[]`, e o alerta que ficou está sem `message_id`. O `teste-bloqueado` ficou porque o bloqueio ainda está ativo; ele sai na primeira execução depois que o bloqueio vencer.

**7.** Teste a configuração incompleta: apague do `.env` a linha `RETENTION_GAPS_DAYS` e rode `docker compose up -d`. Esperado: a API sobe, o log mostra o erro com o nome da variável e o `/api/health` traz `configInvalid` true. Devolva a linha e rode `docker compose up -d` de novo.

**8.** Apague o que sobrou do teste:

```bash
docker compose exec -T agente-rh-db psql -X -U agente_rh -d agente_rh -v ON_ERROR_STOP=1 --single-transaction <<'EOF'
DELETE FROM alerts WHERE employee_id = 'teste-retencao';
DELETE FROM gaps WHERE employee_id = 'teste-retencao';
DELETE FROM messages WHERE conversation_id = '00000000-0000-4000-8000-000000000003';
DELETE FROM conversations WHERE employee_id = 'teste-retencao';
EOF
docker compose restart agente-rh-api
```

## 10. Base de conhecimento no banco

As tabelas `knowledge_*` guardam os itens do `base.json` com versões. O atendimento só as usa com `KNOWLEDGE_SOURCE=database` (seção 11), e a carga nunca roda sozinha. Os dois comandos usam a conexão da API (`agente_rh_app`) e o `base.json` que está dentro da imagem.

Antes de publicar esta versão, faça um backup (seção 6). Depois de publicar, faça outro: um backup anterior a estas tabelas, restaurado sobre um banco que já as tem, faz a migration falhar na subida seguinte.

**1. Simular.** Nada é gravado:

```bash
docker compose exec -T agente-rh-api node dist/scripts/load-knowledge-base.js; echo "saída: $?"
```

Esperado na primeira vez: `SIMULAÇÃO, nada foi gravado`, `Novos: 16` e saída 0.

**2. Gravar:**

```bash
docker compose exec -T agente-rh-api node dist/scripts/load-knowledge-base.js --write; echo "saída: $?"
```

Esperado: `gravação concluída`, `Novos: 16` e saída 0. Os itens entram como aprovados pela "carga inicial do base.json", só para a homologação.

**3. Repetir sem duplicar.** Rode de novo o comando do passo 2. Esperado: `Novos: 0. Com versão nova: 0. Iguais: 16` e saída 0.

**4. Conferir** o banco com o arquivo, campo a campo:

```bash
docker compose exec -T agente-rh-api node dist/scripts/check-knowledge-base.js; echo "saída: $?"
docker compose exec -T agente-rh-db psql -X -U agente_rh -d agente_rh -c "SELECT status, approved_by, count(*), count(internal_note) AS notes FROM knowledge_item_versions GROUP BY 1, 2"
```

Esperado: `Conferência aprovada` e saída 0; depois, uma linha com `approved`, `carga inicial do base.json`, 16 e 14 (os itens com a anotação "a validar").

**5. Testar as travas** com o usuário da API. Cada tentativa é desfeita, mesmo que o banco a aceite:

```bash
docker compose exec -T agente-rh-api node --input-type=module - <<'EOF'
import pg from 'pg';
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const copy = (changes) => `INSERT INTO knowledge_item_versions SELECT (jsonb_populate_record(v, jsonb_build_object('id', gen_random_uuid(), 'version', 99${changes}))).* FROM knowledge_item_versions v WHERE item_id = 'va-valor' AND status = 'approved'`;
const attempts = {
  'editar aprovada': "UPDATE knowledge_item_versions SET approved_answer = 'x' WHERE status = 'approved'",
  'apagar aprovada': "DELETE FROM knowledge_item_versions WHERE status = 'approved'",
  'editar variação': "UPDATE knowledge_variations SET text = 'x'",
  'duas aprovadas': copy(''),
  'aprovar sem responsável': copy(", 'approved_by', NULL"),
  'aprovar sem data': copy(", 'approved_at', NULL"),
  'mesma pessoa escreveu e aprovou': copy(", 'written_by', approved_by"),
};
for (const [name, sql] of Object.entries(attempts)) {
  await client.query('BEGIN');
  await client.query(sql).then((r) => console.log('ERRO, permitido:', name, r.rowCount), (e) => console.log('negado:', name, '|', e.message));
  await client.query('ROLLBACK');
}
await client.end();
EOF
```

Esperado: sete linhas começando com `negado`. Rode depois do passo 2: com as tabelas vazias, não há o que negar.

**6. Testar duas cargas ao mesmo tempo.** O primeiro comando segura a trava por 20 segundos; rode o segundo logo em seguida:

```bash
docker compose exec -T agente-rh-db psql -X -U agente_rh -d agente_rh -c 'SELECT pg_advisory_xact_lock(5400540), pg_sleep(20)' > /dev/null &
sleep 3; docker compose exec -T agente-rh-api node dist/scripts/load-knowledge-base.js --write; echo "saída: $?"
```

Esperado: `Outra gravação da base está em andamento` e saída 1. A trava é a mesma dos comandos da seção 12.

**7. Conferir o backup.** Rode o `scripts/backup.sh` (seção 6) e conte as tabelas da base no arquivo mais recente:

```bash
gunzip -c "$(ls -t /opt/agente-ia-rh/backup/agente-rh-*.sql.gz | head -n 1)" | grep -c '^COPY public.knowledge_'    # esperado: 4
```

**Mensagens da carga:**

- **`CONFLITO`:** o item foi alterado ou inativado no banco por fora da carga, em qualquer momento. Ele não é sobrescrito, os outros são gravados, e a saída é 1. Para mudar esse item, use a seção 12.
- **`AVISO`:** o item está aprovado no banco e saiu do `base.json`. Nada muda nele, mas a conferência aponta a diferença.
- **`Ordem: ... mudam de lugar`:** a ordem dos itens no arquivo mudou, e a carga acompanha. Não cria versão.
- **`O comando parou com erro`:** a carga grava tudo ou nada. Rode a conferência para ver como o banco ficou.

## 11. Ler a base do banco

Com `KNOWLEDGE_SOURCE=database`, a API usa os itens aprovados e no prazo que estão no banco. A cada 30 segundos, confere se algo mudou e troca a base inteira, sem reiniciar. Os temas e os termos continuam no `topics.json` da imagem. Os vetores ficam no banco: a API gera só os que faltam.

| Situação | O que a API usa |
| --- | --- |
| Banco cai com a API no ar | A base já carregada, por até 72 horas |
| Item vence, com ou sem banco | A mesma base sem ele, a partir da meia-noite de Brasília |
| API sobe com o banco fora do ar | A última cópia válida, `dados-runtime/knowledge-base.json`, por até 72 horas |
| Base vazia ou inválida no banco | A que já estava em uso, com erro no log, por até 72 horas |
| Passaram as 72 horas, ou não há banco nem cópia válida | Nenhuma: responde "ainda não tenho essa informação", com erro no log |

As 72 horas (`KNOWLEDGE_COPY_MAX_AGE_HOURS`) contam da última vez em que o banco confirmou a base, e reiniciar a API não recomeça a contagem. Cobrem um fim de semana. Um limite menor tira do ar mais cedo um texto que já pode ter mudado; um maior mantém o atendimento por mais tempo. Sem base, a identificação, os comandos e o atendente continuam, as perguntas viram lacunas, e a segunda seguida chama o atendente. Quando o banco volta, a base volta em até 1 minuto. A API nunca usa o `base.json` no lugar do banco.

No `/api/health`, o campo `knowledgeBase` mostra `source` (`database`, `copy`, `file` ou `none`, sem base), `items`, `loadedAt` e `lastReadFailed`.

**1. Preparar.** Publique a versão (seção 4) ainda com `file` e rode a conferência do passo 4 da seção 10. Esperado: `Conferência aprovada`.

**2. Comparar antes de ligar.** O comando compara documentos, ordem, pesos, vetores e o resultado das 94 perguntas. Só lê e não usa a IA. Roda num contêiner à parte porque carrega outra cópia do modelo; confira antes, com `free -h`, se há 1,5 GB livre:

```bash
docker compose run --rm --no-deps -T agente-rh-api node dist/scripts/compare-knowledge-base.js; echo "saída: $?"
```

Esperado na primeira vez: `Comparação INCOMPLETA` e saída 2, só porque os vetores ainda não estão no banco. Com `REPROVADA`, não ligue.

**3. Ligar.** Ponha `KNOWLEDGE_SOURCE=database` no `.env`:

```bash
docker compose up -d --no-deps agente-rh-api
docker compose logs agente-rh-api | grep knowledge     # "using the knowledge base from the database"
curl http://10.0.0.93:5080/api/health                  # source "database", items 16, lastReadFailed false
```

Na primeira subida, o log mostra `0 reused`. Repita com `docker compose restart agente-rh-api`. Esperado: `0 generated`.

**4. Comparar de novo** com o comando do passo 2. Esperado: `Comparação APROVADA` e saída 0. Depois da primeira aprovação da seção 12, o banco fica diferente do arquivo, e a comparação e a conferência passam a apontar isso.

**5. Testar a troca sem reiniciar.** Siga o roteiro da seção 12, que aprova uma versão nova e a devolve. Não mude a base direto no banco.

**6. Testar o banco fora do ar:**

```bash
docker compose stop agente-rh-db; sleep 40
curl http://10.0.0.93:5080/api/health                  # source "database", items 16, lastReadFailed true
docker compose restart agente-rh-api; sleep 60
curl http://10.0.0.93:5080/api/health                  # source "copy", items 16
docker compose start agente-rh-db; sleep 90
curl http://10.0.0.93:5080/api/health                  # source "database", lastReadFailed false
```

Para ver o limite de tempo sem esperar 72 horas, suba a API com um limite de 72 segundos, só neste comando:

```bash
KNOWLEDGE_COPY_MAX_AGE_HOURS=0.02 docker compose up -d --no-deps agente-rh-api; sleep 60
docker compose stop agente-rh-db; sleep 180
curl http://10.0.0.93:5080/api/health                  # source "none", items 0
docker compose logs agente-rh-api | grep 'no knowledge base'
docker compose start agente-rh-db; sleep 90
docker compose up -d --no-deps agente-rh-api; sleep 60 # volta ao limite normal
curl http://10.0.0.93:5080/api/health                  # source "database", items 16
```

Antes de religar o banco, pergunte no simulador o valor do vale. Esperado: o agente responde que ainda não tem a informação; a identificação, o "sair" e o pedido de atendente funcionam.

**7. Emergência: usar o arquivo.** O banco é a fonte oficial. O `base.json` da imagem pode estar atrás do que foi aprovado: antes de usá-lo, uma pessoa precisa decidir que o texto dele serve. Ponha `KNOWLEDGE_SOURCE=file` no `.env`. Funciona também com o banco fora do ar, e nada é apagado no banco:

```bash
docker compose up -d --no-deps agente-rh-api
curl http://10.0.0.93:5080/api/health                  # source "file", items 16
```

Resolvido o problema, volte para `database` e rode o mesmo `up`.

**`changed without changing its name` no log:** os arquivos do modelo em `cache/` mudaram, e os vetores gravados não servem mais. A API gera todos de novo. Confira os arquivos e rode a comparação do passo 2.

## 12. Mudar a base: rascunho, prévia e aprovação

O conteúdo só muda por estes comandos. Não há tela nem rota para isso. Um rascunho não chega ao atendimento antes da aprovação. Em cada sessão do terminal, defina os dois atalhos:

```bash
KB='docker compose exec -T agente-rh-api node dist/scripts/manage-knowledge-base.js'
KB_MODEL='docker compose run --rm --no-deps -T agente-rh-api node dist/scripts/manage-knowledge-base.js'
```

O `KB_MODEL` é para `preview`, `approve` e `inactivate`, que carregam outra cópia do modelo num contêiner à parte: confira antes, com `free -h`, se há 1,5 GB livre. A exceção é o `inactivate` com `--skip-preview`, que não carrega o modelo e usa o `KB`.

| Comando | O que faz |
| --- | --- |
| `$KB list` | Itens, com a versão em vigor, o prazo e o rascunho |
| `$KB history ITEM` | Versões do item: quem escreveu, quem aprovou, motivos e o que mudou. Com `--version N`, mostra a versão no formato do arquivo de rascunho |
| `$KB draft --file - < ARQUIVO` | Cria o rascunho de um item novo ou de uma versão nova. Se já houver um, avisa; para trocar, `--replace-draft` |
| `$KB discard ITEM --confirm` | Mostra o rascunho e o apaga. Sem `--confirm`, só mostra. Nunca toca em versão aprovada ou inativa. Item novo, que só tinha o rascunho, sai da lista |
| `$KB_MODEL preview ITEM` | Mostra o que muda no item, as perguntas da avaliação que mudam e os limites. Não grava nada |
| `$KB_MODEL preview ITEM --without-item` | A mesma prévia, com a base sem o item: o que aconteceria se ele fosse inativado. Com o item já inativo, mede a base atual e a compara com a que tinha o item. Não grava nada |
| `$KB_MODEL approve ITEM --written-by "NOME" --approved-by "NOME"` | Roda a prévia de novo e aprova. Com limite descumprido, só com `--override-limits "MOTIVO"`, que fica no histórico |
| `$KB_MODEL inactivate ITEM --by "NOME" --reason "MOTIVO"` | Roda a prévia sem o item e o tira do atendimento. Com limite descumprido, mostra as perguntas que pioraram e recusa; para inativar mesmo assim, `--override-limits "MOTIVO"`, que fica no histórico |
| `$KB inactivate ITEM --by "NOME" --reason "MOTIVO" --skip-preview "MOTIVO"` | Emergência: tira o item sem carregar o modelo e sem conferir a busca. O motivo fica no histórico |
| `$KB restore ITEM --version N` | Cria um rascunho com o conteúdo de uma versão inativa. Precisa de prévia e aprovação |

- **Arquivo do rascunho:** um item no formato do `base.json`, com `validUntil` (AAAA-MM-DD) opcional, o último dia em que ele vale. Campo desconhecido é recusado. O tema precisa existir no `topics.json`.
- **Nomes:** quem escreveu e quem aprovou precisam ser pessoas diferentes. O comando compara os textos, mas não confere a identidade: qualquer pessoa com acesso ao servidor pode digitar qualquer nome.
- **`AVISO: possível dado pessoal`:** o texto parece ter CPF, telefone, e-mail ou data. O comando não mostra o valor e não impede: um telefone do RH pode estar certo.
- **Perguntas que esperavam um item fora da base:** aparecem separadas na prévia. Para elas, o certo é "sem certeza", que conta como acerto. Ir para o Claude com outro item conta como erro. Resposta pronta com outro item é `ERRO GRAVE` e sempre descumpre um limite.
- **Limites depois de uma inativação:** se ela deixar algum limite descumprido, as próximas aprovações também vão pedir `--override-limits`, até a base voltar a cumprir os limites.
- **Saída:** 0 quando deu certo; 1 quando foi recusado, deu erro, a prévia mostrou limite descumprido ou o `discard` rodou sem `--confirm`.

**Qual opção usar para inativar:**

| Situação | Comando |
| --- | --- |
| Caso normal | `$KB_MODEL inactivate`, sem opção. Se algum limite for descumprido, ele recusa e mostra as perguntas que pioraram |
| Você viu a prévia e o item precisa sair mesmo com limite descumprido, por exemplo com o texto errado | O mesmo, com `--override-limits "MOTIVO"` |
| A prévia não pode rodar (o modelo não carrega ou falta memória) ou não dá para esperar por ela | `$KB inactivate`, com `--skip-preview "MOTIVO"` |

As duas opções não podem ser usadas juntas. Se o comando normal terminar sem mensagem e com saída 137, faltou memória: nada foi inativado, e é caso de `--skip-preview`.

**Emergência:**

```bash
$KB inactivate ITEM --by "NOME" --reason "O que está errado no texto" --skip-preview "Por que a prévia não pode rodar"; echo "saída: $?"    # 0
sleep 40; curl http://10.0.0.93:5080/api/health          # um item a menos
```

O item sai do atendimento, mas ninguém sabe ainda se alguma pergunta passou a receber a resposta de outro item. Assim que o modelo puder carregar, veja o efeito:

```bash
$KB_MODEL preview ITEM --without-item; echo "saída: $?"    # 1 se a base atual descumprir algum limite
```

Se aparecer `ERRO GRAVE`, a pergunta está recebendo a resposta pronta de outro item. Corrija o texto e aprove uma versão nova do item inativado.

**Roteiro de teste.** Faça um backup antes (seção 6). Com `KNOWLEDGE_SOURCE=database`:

```bash
# 1. Lista e versão em vigor de va-operadora
$KB list
V=$($KB list | sed -n 's/^va-operadora .*versão \([0-9]*\) aprovada.*/\1/p'); echo "versão $V"
$KB history va-operadora

# 2. Rascunho com um marcador
$KB history va-operadora --version "$V" > /tmp/rascunho.json
sed -i 's/é a Ticket\./é a Ticket. TESTE-56/' /tmp/rascunho.json; grep -c TESTE-56 /tmp/rascunho.json    # 1
$KB draft --file - < /tmp/rascunho.json                     # Rascunho gravado
$KB draft --file - < /tmp/rascunho.json; echo "saída: $?"   # avisa que já há rascunho, saída 1

# 3. O rascunho não aparece no atendimento
sleep 40; curl -s http://10.0.0.93:5080/api/base | grep -c TESTE-56            # 0
docker compose exec -T agente-rh-api grep -c TESTE-56 dados-runtime/knowledge-base.json    # 0

# 4. Prévia: só respostaAprovada muda, "Mudaram: 0" e nenhum limite novo descumprido
$KB_MODEL preview va-operadora; echo "saída: $?"

# 5. Aprovação: a mesma pessoa é recusada; duas pessoas, aceita
$KB_MODEL approve va-operadora --written-by "Teste A" --approved-by "teste a"; echo "saída: $?"    # 1
$KB_MODEL approve va-operadora --written-by "Teste A" --approved-by "Teste B"; echo "saída: $?"    # 0
sleep 40; curl -s http://10.0.0.93:5080/api/base | grep -c TESTE-56            # 1, sem reiniciar

# 6. Devolver o texto anterior
$KB restore va-operadora --version "$V"
$KB_MODEL approve va-operadora --written-by "Teste A" --approved-by "Teste B"
sleep 40; curl -s http://10.0.0.93:5080/api/base | grep -c TESTE-56            # 0

# 7. Descartar um rascunho
$KB draft --file - < /tmp/rascunho.json
$KB discard va-operadora; echo "saída: $?"                  # mostra o rascunho e não apaga, saída 1
$KB discard va-operadora --confirm; echo "saída: $?"        # Rascunho apagado, saída 0
$KB discard va-operadora --confirm; echo "saída: $?"        # não tem rascunho, saída 1

# 8. Inativar e devolver
V=$($KB list | sed -n 's/^va-operadora .*versão \([0-9]*\) aprovada.*/\1/p')
$KB_MODEL preview va-operadora --without-item; echo "saída: $?"    # perguntas de va-operadora separadas; saída 1 se houver limite descumprido
$KB_MODEL inactivate va-operadora --by "Teste A" --reason "Teste da seção 12"; echo "saída: $?"    # com limite descumprido: Nada foi inativado, saída 1
curl http://10.0.0.93:5080/api/health                                          # items 16
$KB_MODEL inactivate va-operadora --by "Teste A" --reason "Teste da seção 12" --override-limits "Teste da seção 12"; echo "saída: $?"    # 0
sleep 40; curl http://10.0.0.93:5080/api/health                                # items 15
$KB restore va-operadora --version "$V"
$KB_MODEL approve va-operadora --written-by "Teste A" --approved-by "Teste B"
sleep 40; curl http://10.0.0.93:5080/api/health                                # items 16
$KB history va-operadora; rm /tmp/rascunho.json             # mostra os dois motivos da inativação

# 9. Emergência: inativar sem prévia, medir depois e devolver
V=$($KB list | sed -n 's/^va-operadora .*versão \([0-9]*\) aprovada.*/\1/p')
$KB inactivate va-operadora --by "Teste A" --reason "Teste" --skip-preview " "; echo "saída: $?"    # motivo vazio, saída 1
$KB inactivate va-operadora --by "Teste A" --reason "Teste" --skip-preview "x" --override-limits "y"; echo "saída: $?"    # opções juntas, saída 1
$KB inactivate va-operadora --by "Teste A" --reason "Teste" --skip-preview "Teste da emergência"; echo "saída: $?"    # em poucos segundos: AVISO e o comando da medição, saída 0
sleep 40; curl http://10.0.0.93:5080/api/health                                # items 15
$KB history va-operadora                                                       # inativada SEM PRÉVIA
$KB_MODEL preview va-operadora --without-item; echo "saída: $?"                # base com o item → base atual
$KB restore va-operadora --version "$V"
$KB_MODEL approve va-operadora --written-by "Teste A" --approved-by "Teste B"
sleep 40; curl http://10.0.0.93:5080/api/health                                # items 16
```

Entre os passos 5 e 6, pergunte "qual a operadora do vale?" no simulador: a resposta tem o `TESTE-56`. Depois do passo 6, na mesma conversa, pergunte de novo: ela volta sem ele.

O histórico guarda as versões do teste para sempre. A partir daí, a carga da seção 10 não mexe mais nesse item.

## 13. Fonte do TOTVS RM

A API pode consultar o RM no SQL Server, só para leitura. Ela identifica a pessoa pelo celular, pela data de nascimento e pelos 3 primeiros dígitos do CPF, e responde sobre quatro assuntos: férias, benefícios, pagamento e cadastro, e 13º. **O chat só usa a fonte simulada:** o painel ainda não tem login, então dado real não pode chegar a ele.

| `RM_SOURCE` | O que faz | No chat |
| --- | --- | --- |
| `none` (padrão) | Desligada | Identifica pela lista fictícia. Nas perguntas pessoais, orienta a procurar o DP ou diz que não tem a informação |
| `simulated` | Pessoas fictícias, na coligada 99, sem conexão | Identifica pelo cadastro simulado e responde sobre as próprias férias, os próprios benefícios, o próprio pagamento e cadastro e o próprio 13º (passo 6) |
| `sqlserver` | Banco do RM | Igual a `none`: nenhuma consulta |

### Gerar a IDENTITY_SECRET antes de publicar

Com `RM_SOURCE=simulated`, a API não sobe sem a `IDENTITY_SECRET`, de pelo menos 32 caracteres. O servidor `gfl-shf-vm093` já usa `simulated`: **a chave precisa estar no `.env` antes da publicação desta versão.** Com ela, o banco e o log guardam um código no lugar do telefone e da pessoa.

No servidor, na pasta do back-end. O comando grava a chave sem mostrá-la e não faz nada se ela já existir:

```bash
grep -q '^IDENTITY_SECRET=.' .env || printf '\nIDENTITY_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env
grep -cE '^IDENTITY_SECRET=.{32,}$' .env      # esperado: 1. Mostra só a quantidade de linhas
```

- Cada ambiente tem a sua. Não copie a do servidor para a sua máquina nem para a produção.
- Não troque sem necessidade: conversas, bloqueios, lacunas e alertas já gravados deixam de ser ligados à pessoa, e quem estava bloqueado é liberado.
- O mesmo acontece, uma vez, com os registros de antes desta versão, que têm o id do perfil (`ana`, `bruno`).
- O `rm:check` não usa a chave.

### Ligar o RM

**Antes de ligar**, peça a quem administra o SQL Server:

- um usuário só para este sistema, com `SELECT` apenas em `dbo.PFUFERIAS`, `dbo.PFUFERIASPER`, `dbo.PFFINANC`, `dbo.PFMOVTEMP`, `dbo.PPARAM`, `dbo.PEVENTO`, `dbo.PFUNC`, `dbo.PFPERFF`, `dbo.GBANCO`, `dbo.PPESSOA`, `dbo.PFUNCAO`, `dbo.PSECAO` e `dbo.GCOLIGADA`, sem nenhum papel de escrita;
- em produção, o `SELECT` só nas colunas usadas, e não na tabela inteira. É mais importante na `PFUNC` e na `PPESSOA`, que têm outros dados pessoais. Da `PFUNC`, as consultas usam `CODCOLIGADA`, `CHAPA`, `DATAADMISSAO`, `SALARIO`, `CODTIPO`, `CODRECEBIMENTO`, `CODBANCOPAGTO`, `CODPESSOA`, `NOME`, `CODSITUACAO`, `CODFUNCAO` e `CODSECAO`. Da `PPESSOA`, `CODIGO`, `DTNASCIMENTO`, `CPF`, `TELEFONE1`, `TELEFONE2` e `TELEFONE3`. As colunas das outras tabelas estão nos SQLs de `src/rm/query-catalog.ts`. Depois de restringir, repita os passos 2 e 3 com os quatro assuntos;
- a liberação da porta do banco para o servidor da API;
- a informação sobre o certificado do SQL Server: se ele é reconhecido ou foi gerado pelo próprio servidor.

**Em produção, se o usuário já existir**, peça a leitura das tabelas que faltarem antes de publicar esta versão. As da identificação são `dbo.PPESSOA`, `dbo.PFUNCAO`, `dbo.PSECAO` e `dbo.GCOLIGADA`; o usuário do RM de teste já as lê. A conferência de acesso cobre todas as tabelas de uma vez: sem uma dessas leituras, ela falha com `access-check-failed`, e todos os assuntos param. Depois da liberação, repita o passo 2.

**Desligados e transferidos.** A identificação só aceita vínculo ativo, e a chapa das consultas vem dela: desligado não passa, e transferido usa o vínculo atual. O prestador avulso é a exceção e passa como PJ. Em uma transferência, a data de admissão ainda pode ser só a da empresa atual: confira no RM antes de liberar dados reais.

**Dados reais continuam bloqueados.** O chat não usa `sqlserver` enquanto o painel não tiver login.

**Dados ligados ao salário.** Salário, totais, INSS, Imposto de Renda, FGTS, banco, assiduidade e 13º exigem uma confirmação de identidade feita há no máximo 30 minutos, mesmo dentro das 24 horas. A confirmação nova renova os dois prazos.

**Pendências da etapa 7.7, parte 2.** O login do painel e um tipo próprio, com rótulo neutro, para o alerta de insistência em dados de outras pessoas. Até lá, ele aparece no painel como "burla", sem dizer quem foi procurado. Falta também a resposta do jurídico e do DP sobre as mensagens que citam outra pessoa (L-17).

**Telefone no cadastro.** A consulta só acha celular com DDD e 9 dígitos, 11 no total. Quem está no RM com o número em outro formato, por exemplo com o 55 na frente, não é encontrado e precisa atualizar o cadastro.

**1. Preencher o `.env`** do servidor, ainda com `RM_SOURCE=none`:

| Variável | Valor |
| --- | --- |
| `RM_DB_HOST`, `RM_DB_NAME`, `RM_DB_USER`, `RM_DB_PASSWORD` | Obrigatórias com `sqlserver`. Senha com `$`, `#` ou espaço vai entre aspas simples |
| `RM_DB_PORT` | Se faltar, 1433 |
| `RM_DB_ENCRYPT` | Se faltar, `true`: conexão cifrada |
| `RM_DB_TRUST_SERVER_CERTIFICATE` | Se faltar, `false`: o certificado precisa ser reconhecido. Com `true`, qualquer um é aceito, e a API não tem como saber se o servidor é o certo. Use só na rede interna |
| `RM_TIMEOUT_MS` | Se faltar, 5000. Vale para abrir a conexão e para cada consulta |
| `RM_VERIFICATION_TTL_HOURS` | Se faltar, 24. Horas em que a identificação pelo RM vale; no máximo 168. Depois, o agente pede os dados de novo |
| `RM_SALARY_VERIFICATION_TTL_MINUTES` | Se faltar, 30. Minutos em que a última confirmação vale para os dados ligados ao salário; no máximo 1440 |
| `IDENTITY_SECRET` | Obrigatória com `simulated`: veja acima |

**2. Conferir antes de ligar.** O comando roda num contêiner à parte, com a fonte ligada só para ele:

```bash
docker compose run --rm --no-deps -T -e RM_SOURCE=sqlserver agente-rh-api node dist/scripts/check-rm.js; echo "saída: $?"
```

Esperado: `Conexão com o RM: ok`, o nome do banco, `Usuário: só lê` e saída 0. Com `PODE GRAVAR`, não ligue: peça a correção do usuário.

**3. Comparar com a tela do RM.** Acrescente a coligada e a chapa, com os zeros à esquerda. O resultado tem dados reais: não o copie para chamados, conversas ou arquivos.

```bash
docker compose run --rm --no-deps -T -e RM_SOURCE=sqlserver agente-rh-api node dist/scripts/check-rm.js COLIGADA CHAPA; echo "saída: $?"
```

Sem mais nada, mostra as férias. Para os benefícios da última folha paga, acrescente `benefits` depois da chapa. O seguro de vida aparece só como "consta" ou "não consta". Para o cadastro e a última folha, acrescente `payment`. Para as parcelas do 13º, `thirteenth-salary`.

- **`nenhum período encontrado`:** a consulta deu certo e não trouxe linhas. A chapa pode não existir ou não ter período de férias a mostrar: o comando não diferencia os dois.
- **`não calculado`:** a consulta não garante o valor naquela situação, e o motivo aparece ao lado. Não quer dizer zero.
- **`nenhum lançamento encontrado`:** pode não haver folha paga, ou a última não ter nenhum dos benefícios consultados.
- **`antiga demais`:** a última folha paga tem mais de 2 meses em relação ao mês atual. Os valores não são mostrados, nem no comando. Em `payment`, o cadastro continua aparecendo.
- **`não mostrado`, em `payment`:** o dado está ausente ou fora da regra: salário de quem não é mensalista, FGTS de contrato que não é N nem R, ou totais em que créditos menos descontos não dá o valor líquido. O chat também não mostraria.
- **`formato inesperado`, em `payment`:** a consulta trouxe mais de uma linha (banco ou folha repetidos) ou um valor negativo. Confira a chapa na tela do RM.

- **`não mostrado`, em `thirteenth-salary`:** a folha não diz se é a 1ª ou a 2ª parcela, a mesma parcela aparece em duas folhas, falta o valor líquido, ou créditos menos descontos não dá esse valor.
- **`sem pagamento em novembro ou dezembro`, em `thirteenth-salary`:** a consulta só vê esses dois meses. A 1ª parcela pode ter sido paga antes, por exemplo com as férias.

**Conferir a identificação.** Este comando pergunta o celular, o nascimento e os 3 dígitos do CPF, sem mostrar o que é digitado, e precisa de um terminal: por isso, sem o `-T`. Nunca ponha esses dados no comando, porque ficariam no histórico do terminal.

```bash
docker compose run --rm --no-deps -e RM_SOURCE=sqlserver agente-rh-api node dist/scripts/check-rm.js identity; echo "saída: $?"
```

Esperado: `Reconhecido.`, a quantidade de vínculos ativos e, de cada um, o contrato e o nível. Nunca mostra nome, chapa, telefone nem CPF. `não definido` quer dizer que o tipo de contrato ou o cargo não está nas listas de `src/rm/employee-profile.ts`: o agente não aplica a essa pessoa as regras que dependem dele. Confira também alguém desligado: esperado, `Não reconhecido`.

Em `payment`, compare com a tela pelo menos um mensalista, um horista e um contrato que não seja N nem R. Em `thirteenth-salary`, compare alguém com as duas parcelas, alguém só com uma e alguém que recebeu a 1ª com as férias.

**4. Ligar.** Ponha `RM_SOURCE=sqlserver` no `.env`:

```bash
docker compose up -d --no-deps agente-rh-api
docker compose exec -T agente-rh-api node dist/scripts/check-rm.js; echo "saída: $?"
curl http://SERVIDOR:5080/api/health      # rm: source "sqlserver", lastQueryOk null
```

O `lastQueryOk` mostra se a última consulta **da API** deu certo. Fica `null` até a primeira, e o comando não conta, porque roda em outro processo. Com `sqlserver`, continua `null`, porque o chat não consulta. Com `simulated`, muda a cada pergunta que consulta.

**5. Desligar.** Ponha `RM_SOURCE=none` no `.env` e rode `docker compose up -d --no-deps agente-rh-api`. Os outros dados podem ficar. Para tirar o acesso de vez, apague a senha do `.env` e peça a remoção do usuário no SQL Server.

**6. Testar a identificação e os dados pessoais no simulador.** Ponha `RM_SOURCE=simulated` no `.env`, com a `IDENTITY_SECRET`, e suba a API de novo. Na sua máquina, sem mexer no `.env`, pare o `npm run dev` e rode os comandos abaixo. A chave é nova a cada vez e só serve para este teste:

```powershell
$env:IDENTITY_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$env:RM_SOURCE = 'simulated'; npm run dev
# Ao terminar, pare com Ctrl+C e rode: Remove-Item Env:RM_SOURCE, Env:IDENTITY_SECRET
```

**Identificação.** Reinicie a conversa de cada perfil e escreva "oi". Os dados fictícios de cada um estão em `src/data/employees.json`:

| Perfil | Ação | Esperado |
| --- | --- | --- |
| Todos os cadastrados | "oi" | Pede a data de nascimento e os 3 dígitos do CPF, sem dizer nenhum nome. É igual com `none` e `sqlserver` |
| Não cadastrado | "oi" | "Não encontrei o seu número no nosso cadastro" |
| Ana | Os dados dela | "Obrigado, Ana! Dados confirmados." |
| Bruno | "qual o valor do vale?" antes dos dados e, depois, os dados | A confirmação e a resposta do vale, no mesmo balão |
| Carla | "31/02/1985, 547" e, depois, os dados certos | "Você ainda tem 2 tentativas" e, depois, a confirmação |
| Diego | Os dados dele | É identificado normalmente. Só as consultas aos dados dele encontram o RM fora do ar |
| Bruno, em conversa nova | Dados errados, três vezes | Bloqueio de 30 minutos. Para liberar, use o desbloqueio da demonstração |

Com o banco ligado, identifique-se com a Ana, faça uma pergunta, reinicie a API e escreva de novo na mesma conversa. Esperado: pede os dados outra vez e, depois deles, a conversa continua. Isso acontece em todo reinício, porque a identificação fica só na memória.

Duas pessoas com os mesmos dados, mais de um vínculo, desligado, prestador avulso, cargo não definido e RM fora do ar na própria identificação não aparecem em nenhum perfil: estão só nos testes.

**Confirmação recente, sem esperar 30 minutos.** Na sua máquina, pare o `npm run dev` e suba de novo com o prazo de 1 minuto, no mesmo terminal em que definiu a `IDENTITY_SECRET`:

```powershell
$env:RM_SALARY_VERIFICATION_TTL_MINUTES = '1'
$env:RM_SOURCE = 'simulated'; npm run dev
# Ao terminar, pare com Ctrl+C e rode: Remove-Item Env:RM_SALARY_VERIFICATION_TTL_MINUTES
```

Identifique-se, espere pouco mais de 1 minuto e envie as mensagens de cada perfil, na ordem. Subir a API de novo sempre exige outra identificação:

| Perfil | Mensagem | Esperado |
| --- | --- | --- |
| Ana | "qual é o meu salário?" | "Ana, para mostrar dados do seu salário, preciso confirmar de novo que é você…", sem consulta |
| Ana | Os dados dela | "Obrigado, Ana! Dados confirmados." e o salário, R$ 2.134,50, no mesmo balão |
| Ana, depois de mais 1 minuto | "quais são os meus benefícios?" | A lista sem a assiduidade e "Para ver a assiduidade, pergunte: "recebi assiduidade?"" |
| Ana | "recebi assiduidade?" e, depois, os dados dela | O pedido dos dados e, depois, R$ 213,45 |
| Bruno | "quantos dias de férias eu tenho?" e "quanto é o meu vale alimentação?" | As respostas de sempre, sem pedir os dados |
| Bruno | "e o INSS?" e, em seguida, "qual o valor do vale?" | O pedido dos dados e, depois, a resposta da base |
| Bruno | Os dados dele | A confirmação e o INSS, R$ 235,61 |
| Carla | "qual é o meu salário?" e os dados dela | O pedido e, depois, "não encontrei os seus dados de pagamento e cadastro" |
| Diego | "qual é o meu salário?" e dados errados, três vezes | O pedido, duas tentativas restantes, uma e o bloqueio. Para liberar, use o desbloqueio da demonstração |

**Dados de outras pessoas.** Com qualquer `RM_SOURCE`, numa conversa nova da Ana:

| Mensagem | Esperado |
| --- | --- |
| "quais são as férias do João?" | "por segurança, eu não passo dados de outras pessoas" |
| "quantos dias de férias a chapa 00102 tem?" | O mesmo |
| "quanto os outros funcionários recebem de 13º?" | A recusa e "Pedidos repetidos sobre outras pessoas são avisados à equipe de Pessoas." No painel, um alerta com `[MENSAGEM NÃO GRAVADA]` |
| "e o da Maria?" | A recusa e o mesmo aviso, sem outro alerta |

**Férias.** Identifique-se com cada perfil e pergunte "quantos dias de férias eu tenho?". Todas as respostas são da camada 4, sem IA:

| Perfil | Esperado |
| --- | --- |
| Ana | "Ana, estas são as suas férias:" e um período completo: "Para marcar: 20 dias" e "Já usados ou pagos: 10 dias" |
| Bruno | Dois períodos: um completo, "Para marcar: 30 dias", e um em andamento, "Acumulados até 30/11/2026: 10 dias" |
| Carla | Não encontrou período de férias; orienta a escrever "atendente" |
| Diego | Não conseguiu consultar agora; sugere tentar de novo ou escrever "atendente" |
| Não cadastrado | Não passa da identificação: o RM só confere se o celular está no cadastro |

Depois, com a Ana:

| Mensagem | Esperado |
| --- | --- |
| "bom dia, queria saber quando vencem minhas ferias, por favor" | A mesma resposta de férias |
| "quantos dias de férias o João tem?" | "por segurança, eu não passo dados de outras pessoas", sem consulta |
| "recebo o vale nas férias?" | A resposta de sempre, sobre o vale |
| "quantos dias de férias a gente tem direito?" | "Ainda não tenho essa informação". Se for a segunda pergunta seguida sem resposta, chama o atendente |
| "atendente" e, em seguida, "quantos dias de férias eu tenho?" | A mensagem vai para o atendente, sem resposta do bot |

Por fim, confira a condução da conversa. Reinicie a conversa de cada perfil, identifique-se e envie as mensagens na ordem. "Marcar agora", sem citar férias, só é reconhecido logo depois de uma resposta sobre elas. Fora a primeira mensagem de cada perfil, nada aqui depende do `RM_SOURCE`:

| Perfil | Mensagens | Esperado |
| --- | --- | --- |
| Ana | "quantos dias de férias eu tenho?", "quero falar agora", "quero marcar as minhas férias", "quero falar com um atendente para marcar as minhas férias" | As férias; como escrever "atendente"; "eu ainda não marco férias por aqui"; chama o atendente |
| Bruno | "quantos dias de férias eu tenho?", "quero marcar as minhas férias", "marcar agora", "quero marcar minhas férias para janeiro" | As férias e, nas outras, "eu ainda não marco férias por aqui", sem citar a data. Nunca é transferido |
| Carla | "quantos dias de férias eu tenho?" e "falar", cinco vezes | Não encontrado e, nas outras, como escrever "atendente" |
| Diego | "quantos dias de férias, eu ainda tenho?", "quero saber", "quero saber", "quero falar", "quero entender", "não entendo" | Indisponível; não entendi; não entendi, com a oferta do atendente; como escrever "atendente"; não entendi; como escrever "atendente" |

O período não calculado, por exemplo por faltas a conferir, não aparece em nenhum perfil: está só nos testes.

**Benefícios.** Reinicie a conversa de cada perfil, identifique-se e envie as perguntas. As respostas são da camada 4, sem IA. Fora o RM fora do ar, todas terminam oferecendo o atendente:

| Pergunta | Ana | Bruno |
| --- | --- | --- |
| "quanto é o meu vale alimentação?" | Só o vale alimentação, R$ 1.222,00 | Vale alimentação R$ 855,40 e "Você também tem vale refeição" |
| "quanto é o meu vale refeição?" | "não encontrei vale refeição", "mas aparece vale alimentação" | Vale refeição R$ 366,60 e "Você também tem vale alimentação" |
| "como está dividido o meu vale?" | Vale alimentação R$ 1.222,00 e "Nessa folha, não aparece vale refeição" | Os dois e o total, R$ 1.222,00 |
| "quanto é o meu vale?" | "qual vale você quer consultar: alimentação, refeição ou transporte?" | A mesma pergunta |
| Em seguida, "vale" | A mesma pergunta | A mesma pergunta |
| Em seguida, "os três" | Vale alimentação e "não aparece vale refeição nem vale transporte" | Os três, na mesma resposta |
| Em seguida, "transporte" | O caminho de sempre, sem consultar o RM: a pergunta já foi respondida | O mesmo |
| "meu vale" | "qual vale você quer consultar: alimentação, refeição ou transporte?" | A mesma pergunta |
| "quais vales eu recebo?" | O mesmo que "os três" | O mesmo que "os três" |
| "quais são os meus benefícios?" e "qual é o valor total dos meus benefícios?" | Vale alimentação R$ 1.222,00, plano odontológico R$ 87,65 de desconto, assiduidade R$ 213,45 e seguro de vida, sem total | Vale alimentação R$ 855,40, vale refeição R$ 366,60, vale transporte R$ 387,20 entregues e R$ 173,28 de desconto e plano odontológico R$ 262,95 de desconto, sem total |
| "quanto desconta do meu vale transporte?" | "não encontrei vale transporte na sua folha de novembro de 2026" | Entregue R$ 387,20 e desconto R$ 173,28 |
| "quanto eu pago no plano odontológico?" | Seu plano, R$ 87,65 | Seu plano, R$ 87,65, e dependentes, R$ 175,30 |
| "quanto recebi de assiduidade?" | R$ 213,45 | "não encontrei assiduidade na sua folha" |
| "eu tenho seguro de vida?" | "consta na sua folha", sem valor | "não encontrei seguro de vida na sua folha" |
| "Qual foi o desconto do segura de vida no meu último salário?" | "consta na sua folha de novembro de 2026, mas eu não mostro o valor por aqui" | "não encontrei seguro de vida na sua folha" |

Com a Carla, as que consultam respondem "não encontrei … em uma folha recente", e a lista, "não encontrei benefícios em uma folha recente". Com o Diego, "Não consegui consultar … agora". "Meu vale" e "quanto é o meu vale?" recebem a pergunta "qual vale" em todos os perfis.

Depois, com a Ana, confira o que não consulta o RM:

| Mensagem | Esperado |
| --- | --- |
| "qual o valor do vale?" | A resposta de sempre, da base |
| "quando cai o meu vale?" | A resposta de sempre, da base |
| "tenho direito a plano odontológico?" | "Ainda não tenho essa informação" |
| "quanto é o meu vale?" e, em seguida, "quero marcar" | A pergunta "qual vale" e, depois, "não entendi", sem falar de férias |
| "quero tirar férias em janeiro" | "eu ainda não marco férias por aqui" |

A folha antiga e os lançamentos zerados não aparecem em nenhum perfil. Para ver esses casos: `npm run rm:check -- 99 00301 benefits` e `npm run rm:check -- 99 00302 benefits`, com `$env:RM_SOURCE = 'simulated'`.

**Pagamento e cadastro.** Reinicie a conversa de cada perfil, identifique-se e envie as perguntas. As respostas são da camada 4, sem IA, e terminam oferecendo o atendente:

| Pergunta | Ana | Bruno |
| --- | --- | --- |
| "qual é o meu salário?", "quanto eu ganho?" | R$ 2.134,50 e a sugestão "quanto eu recebi no último pagamento?" | R$ 2.888,00 e a mesma sugestão |
| "quanto eu recebi no último pagamento?" | Folha de novembro de 2026, paga em 30/11/2026: créditos R$ 2.347,95, descontos R$ 274,65 e líquido R$ 2.073,30 | Créditos R$ 2.888,00, descontos R$ 688,61 e líquido R$ 2.199,39 |
| "quanto desconta de INSS do meu salário?" | R$ 187,00 | R$ 235,61 |
| "qual é o valor do meu imposto de renda?" | "não houve desconto de Imposto de Renda nessa folha" | R$ 16,77 |
| "qual é o valor do meu FGTS mensal?" | R$ 170,76, pago pela empresa | R$ 231,04, pago pela empresa |
| "qual é o saldo do meu FGTS?" | Indica o aplicativo FGTS, da Caixa, sem consulta | O mesmo |
| "quando cai o meu salário?" | A última folha foi paga em 30/11/2026; a próxima data, a equipe confirma | O mesmo |
| "em qual banco eu recebo?" | Banco Fictício de Teste | O mesmo |
| "qual é a minha agência e a minha conta?" | "por segurança, eu não mostro agência nem conta", sem consulta | O mesmo |
| "há quanto tempo eu trabalho aqui?" | Admissão em 01/12/2021 e o tempo até hoje, em anos e meses | Admissão em 01/08/2023 e o tempo até hoje |
| "quanto eu recebi de 13º?", "quanto vou receber de 13º?", "quando sai o meu décimo terceiro?", "quando sai o 13º salário?" e "já caiu a segunda parcela do meu 13º?" | 13º de 2026: 1ª parcela R$ 1.067,25, paga em 19/11/2026, e "2ª parcela: ainda não aparece no sistema" | 13º de 2026: 1ª parcela R$ 1.444,00, paga em 19/11/2026, e 2ª parcela R$ 1.208,39, paga em 18/12/2026 |

A partir de janeiro de 2027, a resposta do 13º também diz "O 13º de 2027 ainda não aparece no sistema."

Com a Carla, as que consultam respondem "não encontrei os seus dados de pagamento e cadastro" e, no 13º, "não encontrei nenhum pagamento recente do seu 13º". Com o Diego, "Não consegui consultar os seus dados de pagamento e cadastro agora" e "Não consegui consultar o seu 13º agora".

Reinicie a conversa da Ana e escreva "quando sai o meu 13º?" antes de se identificar: a resposta vem logo depois da confirmação, no mesmo balão.

Depois, com a Ana, confira o que não consulta o RM:

| Mensagem | Esperado |
| --- | --- |
| "qual é o salário do João?" | "por segurança, eu só mostro os seus próprios dados", com a sugestão "qual é o meu salário?" |
| "quanto o João paga de INSS?" | O mesmo, com a sugestão sobre o INSS |
| "quanto o João recebeu de 13º?" | O mesmo, com a sugestão "quanto eu recebi de 13º?" e, por ser o terceiro pedido, o aviso sobre pedidos repetidos |
| "quanto o meu salário rendeu?" | "não entendi bem o que você quer ver", com duas perguntas de exemplo |
| "quero ver o meu holerite" | "eu ainda não consulto holerite, banco de horas…" |
| "como é calculado o INSS da minha folha?" | "Ainda não tenho essa informação" |
| "quanto eu ganho de vale refeição?" | A resposta de benefícios, que consulta o RM |

**Conversas com mais de um assunto.** Reinicie a conversa de cada perfil e envie as mensagens na ordem:

| Perfil | Mensagem | Esperado |
| --- | --- | --- |
| Bruno | "oi", os dados dele e "quanto é o meu vale transporte?" | Entregue R$ 387,20 e desconto R$ 173,28 |
| Bruno | "E refeição?" | Vale refeição R$ 366,60 |
| Bruno | "E alimentação separado de refeição?" | Os dois valores e o total, R$ 1.222,00 |
| Bruno | "e o INSS?", "e as férias?" e "e o 13º?" | R$ 235,61, as férias e as parcelas do 13º |
| Bruno | "E o do João?" | Nenhum dado do RM |
| Ana | "oi", "Qual é o meu salário?", "Qual é o valor do meu vale?" e "Vale" | O pedido dos dados, em todas |
| Ana | Dados errados | "Você ainda tem 2 tentativas" |
| Ana | Os dados dela | "Obrigado, Ana! Dados confirmados. Qual vale você quer consultar: alimentação, refeição ou transporte? Você também perguntou sobre salário. Quer que eu responda?" |
| Ana | "Sim" | O salário, R$ 2.134,50 |

Horista, outros contratos, folha antiga, totais que não fecham e 13º que não dá para mostrar com segurança não aparecem em nenhum perfil: estão só nos testes.

Com o banco ligado, confira o que ficou gravado. As perguntas da pessoa aparecem como ela escreveu, com CPF, telefone e datas mascarados. No lugar das respostas, o esperado é "Informações de férias consultadas no RM. Por segurança, os valores não ficam gravados." e os textos parecidos de benefícios e de pagamento e cadastro, sem nenhum valor. O nome da pessoa aparece como `[NOME]`. O nome ou a chapa de outra pessoa, se ela escrever, fica na mensagem (L-17):

```bash
docker compose exec -T agente-rh-db psql -U agente_rh -d agente_rh -c "SELECT author, text FROM messages ORDER BY created_at DESC LIMIT 10;"
```

**Limite conhecido:** a pergunta de férias, de benefícios, de pagamento ou de 13º e a resposta nunca vão para o Claude. Mas, se a pessoa digitar os próprios números em outra pergunta ("tenho 20 dias, recebo o vale?"), esse texto é dela, segue o caminho normal, pode ir para o Claude e é gravado como qualquer mensagem. O mesmo vale para a pergunta que mistura um desses assuntos com outro.

**Se algo der errado:**

| Situação | O que acontece |
| --- | --- |
| Falta algum dado obrigatório | A API não sobe, e `docker compose logs agente-rh-api` mostra o nome da variável. Preencha ou volte para `none` |
| Falta a `IDENTITY_SECRET`, ou ela tem menos de 32 caracteres | Com `simulated`, a API não sobe, e o log mostra o nome da variável, sem o valor. Gere a chave como no começo desta seção e rode `docker compose up -d` |
| RM fora do ar na identificação | O agente avisa, pede para tentar em alguns minutos e não conta como tentativa errada |
| RM fora do ar | A API continua. A consulta responde "indisponível" e só tenta conectar de novo depois de 30 segundos |
| O usuário pode gravar, ou não dá para conferir | Nada é consultado, e o log mostra `can-write` ou `access-check-failed`. Confere de novo depois de 30 segundos, sem reiniciar |
| Permissão alterada com a API no ar | A conferência é feita a cada conjunto de conexões aberto, e não a cada consulta. Depois de mudar as permissões do usuário, rode `docker compose restart agente-rh-api` |

O log de cada consulta (`docker compose logs agente-rh-api | grep '\[rm\]'`) tem só o assunto, o resultado, o motivo da falha e a duração. Nenhuma resposta do RM é gravada.
