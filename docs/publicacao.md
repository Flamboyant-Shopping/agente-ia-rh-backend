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
| `KNOWLEDGE_SOURCE` | De onde vêm os itens da base: `file` (padrão, também se faltar) ou `database` (seção 11) |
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
};
for (const [name, sql] of Object.entries(attempts)) {
  await client.query('BEGIN');
  await client.query(sql).then((r) => console.log('ERRO, permitido:', name, r.rowCount), (e) => console.log('negado:', name, '|', e.message));
  await client.query('ROLLBACK');
}
await client.end();
EOF
```

Esperado: seis linhas começando com `negado`. Rode depois do passo 2: com as tabelas vazias, não há o que negar.

**6. Testar duas cargas ao mesmo tempo.** O primeiro comando segura a trava por 20 segundos; rode o segundo logo em seguida:

```bash
docker compose exec -T agente-rh-db psql -X -U agente_rh -d agente_rh -c 'SELECT pg_advisory_xact_lock(5400540), pg_sleep(20)' > /dev/null &
sleep 3; docker compose exec -T agente-rh-api node dist/scripts/load-knowledge-base.js --write; echo "saída: $?"
```

Esperado: `Outra carga da base está em andamento` e saída 1.

**7. Conferir o backup.** Rode o `scripts/backup.sh` (seção 6) e conte as tabelas da base no arquivo mais recente:

```bash
gunzip -c "$(ls -t /opt/agente-ia-rh/backup/agente-rh-*.sql.gz | head -n 1)" | grep -c '^COPY public.knowledge_'    # esperado: 4
```

**Mensagens da carga:**

- **`CONFLITO`:** o item foi alterado ou inativado no banco por fora da carga. Ele não é sobrescrito, os outros são gravados, e a saída é 1. Alguém precisa decidir qual texto vale.
- **`AVISO`:** o item está aprovado no banco e saiu do `base.json`. Nada muda nele, mas a conferência aponta a diferença.
- **`Ordem: ... mudam de lugar`:** a ordem dos itens no arquivo mudou, e a carga acompanha. Não cria versão.
- **`O comando parou com erro`:** a carga grava tudo ou nada. Rode a conferência para ver como o banco ficou.

## 11. Ler a base do banco

Com `KNOWLEDGE_SOURCE=database`, a API usa os itens aprovados e no prazo que estão no banco. A cada 30 segundos, confere se algo mudou e troca a base inteira, sem reiniciar. Os temas e os termos continuam no `topics.json` da imagem. Os vetores ficam no banco: a API gera só os que faltam.

| Situação | O que a API usa |
| --- | --- |
| Banco cai com a API no ar | A base já carregada |
| Item vence, com ou sem banco | A mesma base sem ele, a partir da meia-noite de Brasília |
| API sobe com o banco fora do ar | A última cópia válida, `dados-runtime/knowledge-base.json` |
| Sem banco e sem cópia válida | O `base.json` da imagem, com erro no log |
| Base vazia ou inválida no banco | A que já estava em uso, com erro no log |

No `/api/health`, o campo `knowledgeBase` mostra `source` (`database`, `copy` ou `file`), `items`, `loadedAt` e `lastReadFailed`.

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

**4. Comparar de novo** com o comando do passo 2. Esperado: `Comparação APROVADA` e saída 0.

**5. Testar a troca sem reiniciar.** Este teste dá um prazo já vencido ao item `va-operadora`, por meio de uma versão nova, e depois o devolve:

```bash
docker compose exec -T agente-rh-db psql -X -U agente_rh -d agente_rh -v ON_ERROR_STOP=1 --single-transaction <<'EOF'
CREATE TEMP TABLE replaced AS SELECT id FROM knowledge_item_versions WHERE item_id = 'va-operadora' AND status = 'approved';
INSERT INTO knowledge_item_versions SELECT (jsonb_populate_record(v, jsonb_build_object('id', '00000000-0000-4000-8000-000000000051',
  'version', v.version + 1, 'status', 'draft', 'approved_by', NULL, 'approved_at', NULL, 'valid_until', '2026-01-01'))).*
  FROM knowledge_item_versions v WHERE id = (SELECT id FROM replaced);
INSERT INTO knowledge_variations SELECT (jsonb_populate_record(v, '{"version_id":"00000000-0000-4000-8000-000000000051"}'::jsonb)).*
  FROM knowledge_variations v WHERE v.version_id = (SELECT id FROM replaced);
UPDATE knowledge_item_versions SET status = 'inactive', inactivated_at = now() WHERE id = (SELECT id FROM replaced);
UPDATE knowledge_item_versions SET status = 'approved', approved_by = 'teste', approved_at = now() WHERE id = '00000000-0000-4000-8000-000000000051';
EOF
sleep 40; curl http://10.0.0.93:5080/api/health    # items 15, loadedAt novo
```

Para devolver, inative a versão de teste e crie outra sem prazo:

```bash
docker compose exec -T agente-rh-db psql -X -U agente_rh -d agente_rh -v ON_ERROR_STOP=1 --single-transaction <<'EOF'
INSERT INTO knowledge_item_versions SELECT (jsonb_populate_record(v, jsonb_build_object('id', '00000000-0000-4000-8000-000000000052',
  'version', v.version + 1, 'status', 'draft', 'approved_by', NULL, 'approved_at', NULL, 'valid_until', NULL))).*
  FROM knowledge_item_versions v WHERE id = '00000000-0000-4000-8000-000000000051';
INSERT INTO knowledge_variations SELECT (jsonb_populate_record(v, '{"version_id":"00000000-0000-4000-8000-000000000052"}'::jsonb)).*
  FROM knowledge_variations v WHERE v.version_id = '00000000-0000-4000-8000-000000000051';
UPDATE knowledge_item_versions SET status = 'inactive', inactivated_at = now() WHERE id = '00000000-0000-4000-8000-000000000051';
UPDATE knowledge_item_versions SET status = 'approved', approved_by = 'carga inicial do base.json', approved_at = now()
  WHERE id = '00000000-0000-4000-8000-000000000052';
EOF
sleep 40; curl http://10.0.0.93:5080/api/health    # items 16
```

O item fica com duas versões a mais no histórico, porque versão aprovada não pode ser apagada.

**6. Testar o banco fora do ar:**

```bash
docker compose stop agente-rh-db; sleep 40
curl http://10.0.0.93:5080/api/health                  # source "database", items 16, lastReadFailed true
docker compose restart agente-rh-api; sleep 60
curl http://10.0.0.93:5080/api/health                  # source "copy", items 16
docker compose start agente-rh-db; sleep 90
curl http://10.0.0.93:5080/api/health                  # source "database", lastReadFailed false
```

**7. Voltar para o arquivo.** Ponha `KNOWLEDGE_SOURCE=file` no `.env`. Funciona também com o banco fora do ar, e nada é apagado no banco:

```bash
docker compose up -d --no-deps agente-rh-api
curl http://10.0.0.93:5080/api/health                  # source "file", items 16
```

**`changed without changing its name` no log:** os arquivos do modelo em `cache/` mudaram, e os vetores gravados não servem mais. A API gera todos de novo. Confira os arquivos e rode a comparação do passo 2.
