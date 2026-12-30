# agente-ia-rh-backend

API da página de demonstração de um agente de IA de RH que atende colaboradores pelo WhatsApp. O simulador do front-end envia as mensagens para cá, e a API responde passando cada mensagem por uma esteira de 8 camadas.

## O que é e o que não é

**É** uma demonstração local:

- roda na sua máquina com Node.js (Fastify + TypeScript);
- usa só **dados fictícios** (perfis, telefones, datas de nascimento e CPFs inventados, marcados com `"ficticio": true`);
- não depende de banco de dados: a base de conhecimento fica em arquivos JSON no repositório, e sessões, alertas e lacunas ficam em memória. No servidor, um PostgreSQL guarda uma cópia, que volta depois de um reinício (veja "Banco de dados");
- funciona sem IA (respostas roteirizadas) e, opcionalmente, com o Claude na camada 7.

**Não é** um sistema de produção: não se conecta ao WhatsApp, não consulta o cadastro real de colaboradores e não tem autenticação.

## Pré-requisitos

- Node.js 24 ou superior (versão no `.nvmrc`)
- PowerShell ou outro terminal

## Instalação

```powershell
npm install
Copy-Item .env.example .env
```

## Variáveis do `.env`

Todas são opcionais; sem o `.env`, a API sobe com os valores padrão e sem IA.

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `PORT` | `3333` | Porta HTTP da API |
| `HOST` | `127.0.0.1` | Endereço de escuta (use `0.0.0.0` para expor na rede) |
| `CORS_ORIGIN` | `http://localhost:5173` | Origens do front-end aceitas no CORS, separadas por vírgula |
| `NODE_ENV` | `development` | Em `production`, os logs saem em JSON. Nos demais valores, saem no formato legível se o `pino-pretty` estiver instalado; sem ele, também em JSON |
| `ANTHROPIC_API_KEY` | vazia | Chave da Anthropic. Com ela, a camada 7 usa o Claude; vazia, usa o roteirizado |
| `ANTHROPIC_MODEL` | `claude-haiku-5-5` | Modelo do Claude |
| `LLM_MAX_TOKENS` | `800` | Máximo de tokens na resposta do Claude (teto; o custo segue os tokens gerados). Com 400, respostas longas eram cortadas no meio da saída estruturada |
| `LLM_TIMEOUT_MS` | `15000` | Tempo máximo de espera pelo Claude; depois disso, usa o roteirizado |
| `LLM_LIMITE_POR_MINUTO` | `20` | Máximo de chamadas ao Claude por minuto, por processo |
| `LLM_PRECO_ENTRADA_USD_MTOK` | `0.10` | US$ por milhão de tokens de entrada (Haiku 5.5, conferido em 21/10/2026) |
| `LLM_PRECO_SAIDA_USD_MTOK` | `0.50` | US$ por milhão de tokens de saída |
| `LLM_PRECO_CACHE_LEITURA_USD_MTOK` | `0.01` | US$ por milhão de tokens lidos do cache de prompt |
| `LLM_PRECO_CACHE_ESCRITA_USD_MTOK` | `0.125` | US$ por milhão de tokens gravados no cache de prompt |
| `LLM_ORCAMENTO_DIARIO_USD` | `0.50` | Gasto máximo por dia com o Claude; ao atingir, usa o roteirizado até o dia seguinte |
| `LIMIAR_APROVADA` | `0.55` | Similaridade mínima para a camada 6 devolver uma resposta aprovada |
| `LIMIAR_GERADA` | `0.25` | Similaridade mínima para a camada 7 tentar gerar uma resposta |
| `BLOQUEIO_MINUTOS` | `30` | Minutos de bloqueio do perfil depois de 3 confirmações erradas; depois disso, as tentativas zeram |
| `LIMITE_POR_MINUTO` | `20` | Mensagens por minuto de cada perfil na esteira do bot; acima disso, a camada 1 pede para aguardar. Com o atendente ativo, as mensagens não contam e são sempre encaminhadas (acima do limite, só um aviso no log) |
| `RETRIEVER` | `hibrido` | Busca da esteira: `hibrido` (TF-IDF + embeddings, por Reciprocal Rank Fusion), `tfidf` (lexical) ou `embeddings` (semântica). Veja "Busca" abaixo |
| `EMBEDDINGS_MODELO` | `Xenova/multilingual-e5-small` | Modelo de embeddings local (Transformers.js), baixado para `.cache/` na primeira execução |
| `LIMIAR_APROVADA_EMB` | `0.95` | Como `LIMIAR_APROVADA`, na escala dos embeddings |
| `LIMIAR_GERADA_EMB` | `0.89` | Como `LIMIAR_GERADA`, na escala dos embeddings |
| `MARGEM_TRECHOS` | `0.05` | Camada 7: além dos 3 primeiros relevantes, vão ao Claude os seguintes com score a até esta distância do 1º |
| `MAX_TRECHOS` | `5` | Máximo de trechos enviados ao Claude na camada 7 (mínimo 3) |
| `DATABASE_URL` | vazia | Endereço do PostgreSQL. Vazia, a API roda sem banco. No servidor, o `docker-compose.yml` a monta com a `DB_APP_PASSWORD` |
| `KNOWLEDGE_SOURCE` | `file` | De onde vêm os itens da base: `database` (itens aprovados no banco, a fonte oficial, conferidos a cada 30 segundos) ou `file` (`base.json`), só para desenvolvimento e emergência |
| `KNOWLEDGE_COPY_MAX_AGE_HOURS` | `72` | Só com `database`: horas em que a base continua valendo sem confirmação do banco, na memória e na cópia local. Depois, o agente responde que não tem a informação, até o banco voltar |
| `VERIFICATION_TTL_MINUTES` | `30` | Conversa retomada do banco: se a última mensagem tiver esta idade ou mais, o histórico volta, mas o colaborador confirma os dados de novo |
| `RETENTION_MODE` | sem padrão | Exclusão por prazo: `off`, `simulate` (só conta) ou `delete`. Com banco, ausente ou inválida, nada é excluído e o log mostra o erro |
| `RETENTION_CONVERSATIONS_DAYS`, `RETENTION_GAPS_DAYS`, `RETENTION_ALERTS_DAYS`, `RETENTION_ATTEMPTS_DAYS`, `RETENTION_LLM_USAGE_DAYS` | sem padrão | Prazos em dias. No `.env.example`, os provisórios: 90, 180, 180, 30 e 365. Mínimo de 30 (7 nas tentativas). Com qualquer um ausente ou inválido, nada é excluído em nenhuma tabela |
| `RM_SOURCE` | `none` | Consulta ao TOTVS RM: `none` (desligada), `simulated` (pessoas fictícias) ou `sqlserver`. O chat só usa a simulada. Veja "TOTVS RM" |
| `RM_DB_HOST`, `RM_DB_NAME`, `RM_DB_USER`, `RM_DB_PASSWORD` | vazias | Banco do RM. Obrigatórias só com `sqlserver`: faltando alguma, a API não sobe e diz qual |
| `RM_DB_PORT` | `1433` | Porta do SQL Server |
| `RM_DB_ENCRYPT` | `true` | Conexão cifrada |
| `RM_DB_TRUST_SERVER_CERTIFICATE` | `false` | Com `true`, aceita qualquer certificado do servidor |
| `RM_TIMEOUT_MS` | `5000` | Tempo máximo para abrir a conexão e para cada consulta |
| `RM_VERIFICATION_TTL_HOURS` | `24` | Horas em que a identificação pelo RM vale, no máximo 168. Depois, os dados são pedidos de novo |
| `RM_SALARY_VERIFICATION_TTL_MINUTES` | `30` | Minutos em que a última confirmação vale para os dados ligados ao salário, no máximo 1440. Depois, a pessoa confirma de novo para vê-los |
| `IDENTITY_SECRET` | vazia | Obrigatória com `RM_SOURCE=simulated`, com pelo menos 32 caracteres: sem ela, a API não sobe. Gera o código gravado no lugar do telefone e da pessoa. Uma por ambiente. Como gerar: [docs/publicacao.md](docs/publicacao.md), seção 13 |

Os preços servem só para calcular o custo exibido; atualize-os se trocar de modelo.

## Como rodar

```powershell
npm run dev          # desenvolvimento (recarrega ao salvar)
npm run build        # compila para dist/
npm start            # executa a versão compilada
npm test             # testes (nunca chamam o Claude)
npm run lint         # ESLint
npm run typecheck    # checagem de tipos (gera antes o cliente do Prisma)
npm run db:generate  # gera o cliente do Prisma em src/generated (fora do git)
npm run teste:claude # teste manual com o Claude de verdade (gasta centavos)
```

Ao subir, a API registra um resumo com a porta, o modo da LLM, o modelo, o orçamento diário e a quantidade de itens e perfis. Ctrl+C encerra o servidor de forma limpa.

Cada mensagem do chat gera uma linha de log com o perfil, a camada, o custo e a duração. O modo da LLM e os tokens só aparecem quando a camada 7 foi usada; nas outras camadas, `modoLlm` é `nao-usada`. Nenhum texto da conversa, dado de confirmação ou chave vai para o log. As chamadas de `/api/health` só aparecem no log quando há erro.

Quando uma chamada ao Claude falha, o atendimento segue com o roteirizado e o log registra um erro `[llm] Claude call failed`, com o tipo (`invalid_api_key`, `credit_or_rate_limit`, `model_not_found`, `timeout`, `connection` ou `other`) e o status HTTP. Enquanto a falha continua, o log se repete no máximo uma vez por minuto; quando o Claude volta, aparece `[llm] Claude is responding again`. O campo `lastLlmCallFailed` do `/api/health` diz se a última chamada falhou.

## Docker

O `Dockerfile` compila a API e gera uma imagem só com as dependências de produção. Ela roda com o usuário `node` (uid 1000), na porta 3333, e não leva `.env`, chaves nem o modelo de embeddings.

| Pasta no contêiner | Conteúdo | Acesso |
| --- | --- | --- |
| `/app/.cache` | Modelo: `Xenova/multilingual-e5-small/` com `config.json`, `tokenizer.json`, `tokenizer_config.json` e `onnx/model.onnx` | Leitura pelo uid 1000 |
| `/app/dados-runtime` | Gasto do dia e bloqueios (`ESTADO_ARQUIVO`) e, na mesma pasta, a última cópia da base do banco (`knowledge-base.json`) | Escrita pelo uid 1000 |

```bash
docker build -t agente-ia-rh-backend .

docker run -d --init --name agente-rh --stop-timeout 60 --memory=1g --memory-swap=1g -p 127.0.0.1:5080:3333 \
  -e CORS_ORIGIN=http://localhost:5173 \
  -v /opt/agente-ia-rh/cache:/app/.cache:ro \
  -v /opt/agente-ia-rh/dados:/app/dados-runtime \
  agente-ia-rh-backend
```

As variáveis são as mesmas do `.env`, passadas com `-e` ou `--env-file`. Não passe `HOST=127.0.0.1` ao contêiner: a API ficaria inacessível de fora dele. O `--stop-timeout` dá tempo de terminar uma resposta do Claude em andamento antes de salvar o estado e sair.

O `docker-compose.yml` sobe o sistema inteiro no servidor (banco, migrations, API e front). O passo a passo, com o `.env` do servidor, o backup e a restauração do banco e o acesso por túnel SSH, está em [docs/publicacao.md](docs/publicacao.md).

## Banco de dados

PostgreSQL 15 com pgvector, acessado pelo Prisma 6.19.3. Guarda as conversas, as lacunas, os alertas, os bloqueios e o gasto com o Claude, para continuarem depois de um reinício da API. Sem `DATABASE_URL`, ou com o banco fora do ar, o atendimento funciona só com a memória e o arquivo de estado.

| Tabela | Conteúdo |
| --- | --- |
| `conversations` | Uma linha por sessão (o `id` é o `sessaoId`): colaborador, canal, situação (`bot`, `human_agent` ou `closed`), estado em JSON com versão, resumo da memória, criação e última mensagem |
| `messages` | Conversa, autor (`employee`, `bot` ou `human_agent`), texto, camada, tema e horário |
| `gaps` | Lacunas: colaborador, conversa, pergunta mascarada e horário |
| `alerts` | Alertas: colaborador, tipo (`verification`, `misconduct` ou `bypass`), conversa, mensagem e horário. Sem texto: o trecho vem de `messages` |
| `identification_attempts` | Uma linha por colaborador: tentativas erradas, bloqueado até e última mudança |
| `llm_usage` | Uma linha por chamada ao Claude: tipo (`rewrite`, `summary` ou `answer`), modelo, custo, dia em Brasília e horário |
| `knowledge_items` | Itens da base de conhecimento, com o mesmo id do `base.json` e a posição na base, que desempata a busca. O atendimento só usa a base do banco com `KNOWLEDGE_SOURCE=database` |
| `knowledge_item_versions` | Versões de cada item: situação (`draft`, `approved` ou `inactive`), origem, conteúdo, hash, quem escreveu, quem aprovou e quando, validade opcional, quem inativou o item e por quê e o motivo de aprovar ou inativar com um limite descumprido ou de inativar sem a prévia |
| `knowledge_variations` | Variações da pergunta de cada versão, em ordem |
| `embedding_models` | Modelos que geraram vetores, com o vetor de uma frase fixa, que mostra se os arquivos do modelo mudaram |
| `knowledge_embeddings` | Vetor (384 dimensões) de cada pergunta e variação, por modelo e versão |

- **Gravação:** a sessão em memória continua valendo. Depois de cada resposta, uma cópia vai para o banco em segundo plano, em ordem e sem atrasar a resposta. O que não foi gravado fica em memória e vai quando o banco voltar. Ao encerrar, a API espera as gravações pendentes.
- **Retomada:** quando o `sessaoId` não está em memória, a API busca a conversa no banco por até 3 segundos. Ela só volta se estiver aberta e for do mesmo colaborador; senão, começa uma sessão nova. Com a última mensagem há 30 minutos ou mais (`VERIFICATION_TTL_MINUTES`), os dados são confirmados de novo. Com a identificação pelo RM, são confirmados depois de todo reinício e a cada 24 horas (`RM_VERIFICATION_TTL_HOURS`), e os dados ligados ao salário pedem uma confirmação de até 30 minutos.
- **Encerramento:** "sair" e `/chat/reiniciar` marcam a conversa como `closed`, sem apagar.
- **Dados pessoais:** o texto do colaborador e o do atendente são gravados mascarados. Mensagens da identificação, e qualquer texto com a data de nascimento ou os dígitos do CPF da pessoa, nunca são gravados (`src/security/storable-text.ts`). Depois da identificação, a mensagem do colaborador com esses dados vira um registro com `[MENSAGEM NÃO GRAVADA]`, o autor e o horário; antes dela, não há registro. Os prazos de guarda são provisórios, até a decisão do RH e do jurídico. Até lá, só dados fictícios.
- **Exclusão por prazo** (`src/retention/`): uma vez por dia, a partir das 3h de Brasília, em lotes de 500. Se a API ou o banco estiverem fora do ar, roda quando os dois voltarem; depois de uma falha, tenta de novo em 30 minutos. Conversas em uso ficam para o dia seguinte. A conversa antiga que continua aberta perde as mensagens vencidas e o contexto. Bloqueio ativo nunca sai. O log tem só as quantidades, e o campo `retention` do `/api/health` mostra o modo, a última execução concluída desde a subida (`lastCompletedAt`), a falha (`lastRunFailed`) e a configuração inválida (`configInvalid`). Teste no servidor: [docs/publicacao.md](docs/publicacao.md), seção 9.
- **Leitura da base no banco** (`KNOWLEDGE_SOURCE=database`, `src/knowledge/knowledge-sync.ts`): a API monta a base com os itens aprovados e no prazo e a troca inteira quando algo muda. Base vazia ou inválida nunca substitui a atual. A validade é conferida em cada mensagem, no horário de Brasília: o item vale até o fim do último dia e sai na virada, mesmo com o banco fora do ar. Com o banco fora do ar, a API segue com a base carregada e, ao subir, usa a última cópia válida, nos dois casos por até `KNOWLEDGE_COPY_MAX_AGE_HOURS` desde a última confirmação do banco. Depois disso, ou sem cópia válida, fica sem base: responde que não tem a informação, registra erro e nunca usa o `base.json`. Identificação, comandos e atendente continuam. Depois de uma troca, a resposta que usou um item alterado ou retirado não vai mais para o Claude. O campo `knowledgeBase` do `/api/health` mostra a origem em uso (`source`: `database`, `copy`, `file` ou `none`), a quantidade de itens (`items`), quando entrou em uso (`loadedAt`) e se a última leitura falhou (`lastReadFailed`). `npm run knowledge:compare` compara a base do banco com a do arquivo, inclusive nas 94 perguntas da avaliação, e só lê. No servidor: [docs/publicacao.md](docs/publicacao.md), seção 11.
- **Rascunhos e aprovação** (`npm run knowledge:manage -- COMANDO`, sem rota HTTP): `list`, `history`, `draft`, `discard`, `preview`, `approve`, `inactivate` e `restore`. O conteúdo no banco só muda por um rascunho aprovado, com o nome de quem escreveu e o de quem aprovou, que precisam ser diferentes. A prévia mostra o que muda no item e nas 94 perguntas da avaliação e não grava nada; com `--without-item`, mede a base sem o item. Se um limite da busca for descumprido, a aprovação e a inativação exigem `--override-limits` com o motivo. Na emergência, `inactivate --skip-preview` tira o item sem carregar o modelo e sem conferir a busca. `discard` apaga só o rascunho, com `--confirm`. Todos avisam quando um texto parece ter CPF, telefone, e-mail ou data, sem mostrar o valor e sem impedir. Passo a passo e formato do arquivo: [docs/publicacao.md](docs/publicacao.md), seção 12.
- **Carga da base no banco**, para um banco vazio ou para itens nunca alterados por fora dela: `npm run knowledge:load` mostra o que a carga faria, e com `-- --write` grava. Item igual não muda; diferente ganha outra versão e a anterior fica inativa; com qualquer rascunho ou alteração feita no banco, é conflito e não é sobrescrito; o que saiu do arquivo só gera aviso. `npm run knowledge:check` compara o banco com o arquivo, campo a campo. Os dois usam a `DATABASE_URL` e saem com código 1 com erro, conflito ou diferença. O banco recusa duas versões aprovadas do mesmo item, aprovação sem responsável e data e mudança em versão aprovada. No servidor: [docs/publicacao.md](docs/publicacao.md), seção 10.
- **Backup:** `scripts/backup.sh`, às 2h, pelo cron do servidor (seção 6 do mesmo guia).
- **Bloqueios e gasto do dia:** a memória decide, e o `estado.json` continua sendo gravado. No primeiro contato com o banco, vale a mudança mais recente de cada bloqueio e o maior total do gasto entre o arquivo e o banco. Se o arquivo tiver um total maior, a diferença conta no limite do dia, mas não vira linha em `llm_usage`.
- **Claude suspenso:** se a API subir com o banco fora do ar e o `estado.json` perdido ou ilegível, o gasto do dia é desconhecido. O atendimento segue com as respostas aprovadas e roteirizadas, e o Claude volta quando o banco responder ou o dia virar.

- **Reconexão:** ao subir, a API espera o banco por até 3 segundos e depois atende de qualquer forma. Se a conexão falhar, tenta de novo depois de 1 segundo e dobra a espera até 1 minuto. Com o banco no ar, verifica a cada 30 segundos. O log registra só as mudanças, sem a senha: `connection ok`, `connection failed` e `connection restored`.
- **Usuários:** `agente_rh` é administrador e fica só para as migrations. A API usa `agente_rh_app`, que lê, inclui, altera e exclui dados, mas não cria nem apaga tabelas, extensões ou usuários. O `prisma/app-user.mjs` cria esse usuário e as permissões, depois das migrations.
- **`src/database/`:** único lugar que acessa o banco. `isDatabaseAvailable()` informa se ele está disponível. O gravador das conversas fica em `conversation-recorder.ts`, e a ligação com a sessão, em `src/pipeline/conversation-persistence.ts`. Os testes usam um cliente falso e tabelas em memória.
- **`prisma/schema.prisma`:** modelos. O cliente gerado é todo em JavaScript (`engineType = "client"`, com o `@prisma/adapter-pg`), por isso a imagem da API não tem o CLI, o motor nativo nem o openssl.
- **`prisma/migrations/`:** migrations em SQL. No servidor, o serviço `agente-rh-migrate` aplica as pendentes antes de a API subir. Nunca edite uma migration já aplicada: crie outra.
- **`overrides` do `package.json`:** `deepmerge-ts` 8.0.3 e `effect` 3.22.6 corrigem falhas altas das versões que o Prisma 6.19.3 fixa. Reveja ao atualizar o Prisma.

## TOTVS RM

`src/rm/` consulta o RM no SQL Server, só para leitura. Os assuntos são férias, benefícios (vale alimentação, vale refeição, vale transporte, odontológico, assiduidade e seguro de vida), pagamento e cadastro (salário, última folha, INSS, Imposto de Renda, FGTS do mês, dia do pagamento, banco e admissão) e 13º. **O chat só usa a fonte simulada, e nenhum dado do RM vai para o Claude, nem o nome.**

- **Identificação:** com `RM_SOURCE=simulated`, o celular, a data de nascimento e os 3 dígitos do CPF são conferidos no cadastro, e as consultas usam a chapa encontrada ali. Só vale vínculo ativo. Vale 24 horas e fica só na memória: depois de um reinício, a pessoa confirma de novo e a conversa continua. Com mais de um vínculo, nenhum dado pessoal é mostrado; sem o contrato ou o nível, o agente diz que ainda não sabe qual regra vale. Telefone, chapa, CPF, nascimento e nome nunca vão para o banco, o arquivo de estado ou o log. Com `none` ou `sqlserver`, vale a lista de `employees.json`.
- **Dados ligados ao salário:** salário, último pagamento, INSS, Imposto de Renda, FGTS do mês, banco, assiduidade e 13º só aparecem se a última confirmação tiver no máximo 30 minutos (`RM_SALARY_VERIFICATION_TTL_MINUTES`). Depois disso, o agente pede os dados de novo, sem consultar o RM, e responde à pergunta que ficou esperando. Quem muda de assunto é atendido normalmente. A lista de todos os benefícios sai sem a assiduidade.
- **Dados de outras pessoas:** o agente recusa, com qualquer `RM_SOURCE`. No terceiro pedido da mesma conversa, gera um alerta, sem dizer quem foi procurado, e passa a avisar que os pedidos repetidos chegam à equipe de Pessoas. Ninguém é bloqueado nem transferido por isso (`src/pipeline/other-person.ts`). O alerta usa o tipo `burla` até a parte 2 da etapa 7.7.
- **No chat:** com `RM_SOURCE=simulated`, a camada 4 responde às perguntas da pessoa sobre as próprias férias, os próprios benefícios, o próprio pagamento e cadastro e o próprio 13º, com texto fixo. Com `none` ou `sqlserver`, nada é consultado: o painel ainda não tem login. A trava fica só em `chat-source.ts`.
- **Pedido para marcar férias:** recebe um texto fixo que orienta a escrever "atendente", com qualquer `RM_SOURCE`, sem consultar o RM (`src/pipeline/vacation-booking.ts`). O agente não lê, não repete e não confirma a data que a pessoa escrever.
- **Benefícios:** vêm da última folha paga, lidos pelo código do evento. Folha com mais de 2 meses não é mostrada, e o valor do seguro de vida nunca sai da consulta. "Qual o valor do vale?", sem dizer que é o da pessoa, continua respondida pela base.
- **Pagamento e cadastro:** o salário só aparece para mensalista; o FGTS do mês, só nos contratos com 8%; os totais, só se a conta fecha. Fora disso, o agente diz que não consegue mostrar com segurança. Agência e conta nunca são consultadas. O saldo do FGTS não está no RM: um texto fixo indica o aplicativo da Caixa.
- **13º:** só as parcelas já pagas em novembro e dezembro, com o valor líquido, do ano mais recente que tiver pagamento (o atual ou o anterior). Nada é calculado nem estimado. Se não der para saber qual é a parcela, ou se a conta não fechar, o agente diz que não consegue mostrar com segurança.
- **Pergunta que cita salário, pagamento, INSS, Imposto de Renda, FGTS ou 13º e não foi reconhecida:** com a fonte simulada, nada é consultado. Se parece ser sobre outra pessoa ("qual é o salário do João?"), o agente diz que só mostra os próprios dados e sugere a pergunta certa. Se não parece, diz que não entendeu e sugere duas perguntas. Regra geral ("como é calculado o INSS?") segue a esteira.
- **Continuação:** logo depois de uma dessas respostas, "e refeição?", "e o INSS?" ou "e as férias?" também é respondida com os dados da pessoa. Só vale na mensagem seguinte, e "e o do João?" não consulta (`src/pipeline/own-data-question.ts`).
- **O que fica gravado:** a resposta com dados aparece só na hora. No histórico e no banco fica um texto no lugar dela. A pergunta fica na tabela `messages`, mascarada, que nunca é lida de volta; no histórico fica só uma marca, e ela não é usada nas mensagens seguintes. Se a pessoa digitar os próprios números em outra pergunta, esse texto segue o caminho normal e pode ir para o Claude.
- **Resultado:** `ok`, `not-found` (nenhum registro encontrado; não diz se a pessoa existe) ou `unavailable`. Falha do RM nunca derruba a API nem lança erro. Dias não calculados são `null`, nunca zero.
- **Só leitura:** as consultas são constantes em `query-catalog.ts`, com parâmetros tipados. A cada pool aberto, a API confere os papéis e as permissões do usuário; se ele puder gravar, ou se a conferência falhar, nada é consultado.
- **Conexão:** até 4 conexões, abertas no primeiro uso. Depois de uma falha, espera 30 segundos para tentar de novo.
- **Privacidade:** o log tem só o assunto, o resultado, o motivo da falha e a duração. Nenhuma resposta é gravada. O campo `rm` do `/api/health` mostra a fonte (`source`) e se a última consulta deu certo (`lastQueryOk`).
- **Fonte simulada:** coligada 99, com chapas ligadas aos perfis de demonstração, em `simulated-source.ts`.

```powershell
npm run rm:check                        # conexão, banco e se o usuário só lê
npm run rm:check -- 99 00101            # períodos de férias da coligada e da chapa
npm run rm:check -- 99 00101 benefits   # benefícios da última folha
npm run rm:check -- 99 00101 payment    # cadastro e última folha
npm run rm:check -- 99 00101 thirteenth-salary   # parcelas do 13º
npm run rm:check -- identity            # pergunta os dados e diz se a pessoa seria reconhecida
```

Como ligar no servidor e o roteiro de teste no simulador, por perfil: [docs/publicacao.md](docs/publicacao.md), seção 13.

## Testes

```powershell
npm test                 # todos os testes, um por linha, com o resumo no final (sai com código 1 se algo falhar)
npm run test:rotas       # só os testes de integração das rotas (test/routes)
npm run test:cobertura   # cobertura: tabela no terminal e relatório HTML em coverage/index.html
npm run test:rag         # testes do buscador por embeddings com o modelo real (baixa o modelo na 1ª vez)
npm run avaliar:busca    # avaliação da busca, sem Claude e sem banco (sai com código 1 se um limite for descumprido ou se a busca mudar)
npm run avaliar:ponta-a-ponta               # só mostra a quantidade de chamadas e o custo estimado
npm run avaliar:ponta-a-ponta -- --confirm  # avaliação das respostas com o Claude de verdade (gasta centavos)
```

- **Avaliações** (`src/evaluation/`): nunca rodam com `npm test`, usam sempre o `base.json`, não leem nem gravam no banco, mesmo com `DATABASE_URL` e `KNOWLEDGE_SOURCE=database` no `.env`, e não gravam no `estado.json`.
  - **Busca:** confere os limites de `search-limits.ts` na busca híbrida, mesmo que o `.env` tenha outro `RETRIEVER`. Com `$env:RETRIEVER = 'tfidf'` ou `'embeddings'` no terminal, ou com `-- --categoria <nome>`, só compara. `-- --salvar <arquivo>` grava o relatório.
  - **Referência da busca:** `test/evaluation/search-reference.json` tem o 1º lugar, a similaridade e a decisão de cada uma das 94 perguntas, nos três modos. A avaliação reprova se algo mudar ou se o arquivo não existir. `npm run eval:search-reference` grava o arquivo. Se ele já existir, só mostra as diferenças, a não ser com `-- --replace`. Só troque quando a mudança na busca ou no conteúdo foi pedida. `-- --code <pasta>` mede o código de outra cópia do projeto, como um `git worktree` de um commit anterior.
  - **Respostas:** opções `--max-cost-usd` (padrão 0.10) e `--salvar <arquivo>`. Cada caso roda uma vez, e os de quem diz o dia da admissão não chamam o Claude. Não começa se a estimativa passar do custo máximo e para antes da conversa que poderia passar dele. O texto é conferido por regras fixas, em `cases.ts`. O gasto não entra no orçamento diário da API.
  - **Falhas conhecidas:** casos com `knownFailure` aparecem no relatório e não reprovam. Quando passam a acertar, o relatório avisa. Hoje não há nenhum: todo caso que erra reprova.

- `npm test` sempre usa `RETRIEVER=tfidf` (rápido e sem download). O buscador por embeddings tem um teste com embeddings falsos em `test/retriever.test.ts` e o teste com o modelo real em `test/rag/`, só em `npm run test:rag`.
- Os testes de rota usam `buildApp()` e `app.inject()` do Fastify: não sobem servidor, não abrem porta e não acessam a rede.
- `test/helpers/app.ts` cria um app por arquivo, zera sessões, alertas, lacunas e o orçamento diário antes de cada teste e identifica perfis com a confirmação lida de `src/data/employees.json`.
- O `vitest.config.ts` força `ANTHROPIC_API_KEY` vazia, então a camada 7 roda no modo roteirizado. `test/routes/chat-claude.test.ts` injeta um `GeradorClaude` com o cliente da Anthropic mockado para cobrir o modo `claude`.
- Há um arquivo por rota em `test/routes/`, com a lista dos casos cobertos no topo. A meta de cobertura é 80% das linhas de `src/`; abaixo disso, `test:cobertura` falha.

## Mapa da esteira

Cada mensagem passa pelas camadas em ordem. A primeira que resolver responde e as seguintes são puladas. A orquestração fica em `src/pipeline/pipeline.ts`. Antes da esteira, o perfil bloqueado (ver camada 2) recebe só a mensagem de bloqueio, sem passar por nenhuma outra camada.

**Regra central:** a base de conhecimento em uso é a única fonte de respostas do agente: os itens aprovados no banco, a fonte oficial (`KNOWLEDGE_SOURCE=database`), ou o `src/data/base.json`, em desenvolvimento e emergência (`file`). A camada 6 devolve o texto aprovado; a camada 7 só gera com trechos da base liberados para o perfil e descarta respostas que não citam esses trechos. Fora da base, o bot usa só os textos fixos de `messages.ts`.

| Camada | O que faz | Arquivo |
| --- | --- | --- |
| 1. Recepção e controle | Recusa mensagem vazia, com mais de 500 caracteres ou acima de `LIMITE_POR_MINUTO` (padrão 20) por minuto. O limite vale para o perfil, em qualquer sessão, e só conta mensagens da esteira do bot. Com o atendente ativo, a camada 1 não responde | `src/pipeline/layers/layer1-control.ts` |
| 2. Identificação | Bloqueia número não cadastrado; pede data de nascimento e 3 primeiros dígitos do CPF, sem dizer o nome. Confere na lista fictícia ou, com `RM_SOURCE=simulated`, no RM (veja "TOTVS RM"). Mensagem sem cara de confirmação (sem data nem 3 dígitos) não conta tentativa: vira dúvida pendente e o bot pede os dados de novo. Ficam até 3 dúvidas pendentes, em ordem; depois da confirmação, a última que o agente entende é respondida e as outras são citadas no mesmo balão, só pelo assunto ("Você também perguntou sobre salário. Quer que eu responda?"). "Sim", na mensagem seguinte, responde (`src/pipeline/pending-questions.ts`). As confirmações erradas se acumulam **por perfil** (no produto, por telefone): na 3ª, o perfil fica bloqueado por `BLOQUEIO_MINUTOS` em todas as sessões; abrir sessão nova ou reiniciar a conversa não libera. O registro fica em `src/pipeline/employee-control.ts` | `src/pipeline/layers/layer2-identification.ts` |
| 3. Atendimento humano ativo | Com atendente na conversa, só encaminha; "encerrar atendimento" volta ao bot. Ofensa, assédio e burla geram alerta ao RH (`alerta: true`), mas a mensagem segue para o atendente | `src/pipeline/layers/layer3-human-agent.ts` |
| 4. Comandos e mensagens padrão | Saudação, agradecimento, frases de condução ("tenho outra dúvida", "ok"), pedido de atendente (transbordo), "quero falar" e "não entendi" (explica como chamar o atendente, sem transferir), pedido para marcar férias, férias, benefícios, pagamento, cadastro e 13º da própria pessoa (só com `RM_SOURCE=simulated`), "sair" e pedido de dado pessoal (salário, holerite, saldo de férias, banco de horas, descontos do mês), que recebe a orientação de consultar o portal do RM ou o DP. Se a base tem resposta aprovada para a pergunta, ela vence o dado pessoal. Mensagem só com a data de nascimento e os dígitos do CPF, já com a identificação feita, recebe um texto fixo; junto com uma pergunta, esses dados são retirados antes da busca e do Claude | `src/pipeline/layers/layer4-commands.ts` |
| 5. Filtro de segurança | Ofensas e assédio (alerta de conduta), tentativas de burla (alerta de burla) e assuntos fora de escopo (esportes, entretenimento, notícias, clima, política, receitas), que recebem recusa educada sem lacuna. Listas em `src/pipeline/safety-lists.ts` | `src/pipeline/layers/layer5-safety.ts` |
| 6. Respostas aprovadas | Busca a resposta aprovada mais parecida entre os itens liberados para o perfil. Item sensível faz transbordo. Pergunta com dados do próprio colaborador (datas, números, "eu entrei") ou que continua a conversa passa para a camada 7, para a regra ser aplicada ao caso | `src/pipeline/layers/layer6-approved.ts` |
| 7. Resposta gerada | Claude (ou roteirizado) a partir dos itens mais próximos. Entende continuações ("como falei", "nesse caso", "e onde...?") pela pergunta e pelo tema anteriores; assunto novo não herda nada. Quem diz que entrou até o dia 15 recebe um texto fixo, sem o Claude, até o RH confirmar a regra (`admission-rule.ts`, pendência L-16); do dia 16 em diante, recebe a resposta aprovada do item, também sem o Claude. Sem item relevante, não chama o Claude. Confiança abaixo de 0.5 ou resposta sem trecho da base seguem para a 8. Condução, fora de escopo e dado pessoal reconhecidos pelo Claude recebem o texto fixo | `src/pipeline/layers/layer7-generated.ts` |
| 8. Sem certeza | Registra a lacuna e oferece atendente; na segunda vez seguida, faz transbordo. Mensagem com menos de 3 palavras significativas só pede mais detalhes e, da segunda vez seguida em diante, também oferece o atendente, sem transferir | `src/pipeline/layers/layer8-uncertain.ts` |

Arquivos de apoio: `src/rag/` (buscadores, embeddings e índice), `employee-control.ts` (bloqueio e limite por perfil), `conversation.ts` (sinais de continuação e caso específico), `admission-rule.ts` (dia da admissão), `src/knowledge/` (base em uso e troca), `search.ts` (similaridade), `generator.ts` e `claude-generator.ts` (camada 7), `system-prompt.ts`, `budget.ts`, `sessions.ts`, `records.ts` (alertas e lacunas), `normalize.ts` e `messages.ts`.

## Endpoints

Todos ficam sob o prefixo `/api`. Os erros sempre voltam em JSON, no formato `{ "erro": "mensagem em português" }`: 400 para entrada inválida (com o nome do campo), 404 para rota, perfil ou sessão inexistente, 409 para sessão fora do atendimento e 413 para corpo acima de 10 KB. Nenhuma rota devolve dados de confirmação (CPF ou nascimento).

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/health` | Situação da API, modo da LLM, modelo, gasto do dia, orçamento, se a última chamada ao Claude falhou, situação da exclusão por prazo, base em uso e fonte do RM |
| GET | `/perfis` | Perfis de demonstração, sem os dados de confirmação |
| GET | `/base` | Itens da base e temas; com `?perfilId=`, só os itens liberados para aquele perfil |
| GET | `/temas` | Os 9 temas, em ordem, com a situação de cada um |
| POST | `/chat` | Passa a mensagem pela esteira e devolve a resposta do bot |
| POST | `/chat/reiniciar` | Apaga uma sessão da memória e encerra a conversa no banco |
| POST | `/chat/desbloquear` | **Só para a demonstração:** `{ "perfilId": "bruno" }` libera o perfil bloqueado e devolve `{ perfilId, estavaBloqueado }`. No produto, quem libera é o RH |
| POST | `/chat/atendente` | **Só para a demonstração:** simula o atendente humano. Veja abaixo |
| GET | `/alertas` | Alertas de identificação, conduta e burla, mais recentes primeiro |
| GET | `/lacunas` | Perguntas sem resposta, mais recentes primeiro |

### Exemplos em PowerShell

```powershell
$api = 'http://127.0.0.1:3333/api'

Invoke-RestMethod "$api/health"
Invoke-RestMethod "$api/perfis"
Invoke-RestMethod "$api/temas"
(Invoke-RestMethod "$api/base?perfilId=carla").itens | Select-Object id, perguntaPrincipal

# Chat: a 1ª mensagem pede a identificação e guarda a dúvida
$corpo = @{ perfilId = 'bruno'; mensagem = 'qual o valor do vale?' } | ConvertTo-Json
$r = Invoke-RestMethod "$api/chat" -Method Post -ContentType 'application/json' -Body $corpo
$r.respostas

# Confirmação com os dados fictícios do Bruno: confirma e já responde a dúvida
$corpo = @{ perfilId = 'bruno'; mensagem = '12/03/1990, 123'; sessaoId = $r.sessaoId } | ConvertTo-Json
$r = Invoke-RestMethod "$api/chat" -Method Post -ContentType 'application/json' -Body $corpo
$r.respostas
$r.camada        # 6
$r.trilha | Format-Table

# Reiniciar a conversa
$corpo = @{ sessaoId = $r.sessaoId } | ConvertTo-Json
Invoke-RestMethod "$api/chat/reiniciar" -Method Post -ContentType 'application/json' -Body $corpo

Invoke-RestMethod "$api/alertas"
Invoke-RestMethod "$api/lacunas"
```

### Resposta do `/chat`

| Campo | Conteúdo |
| --- | --- |
| `sessaoId` | Reenvie nas mensagens seguintes; sem ele, ou se a sessão não está em memória nem pode ser retomada do banco, uma sessão nova é criada |
| `respostas` | Um ou mais balões do bot |
| `camada` | Camada que resolveu (1 a 8) |
| `trilha` | Cada camada com `passou`, `resolveu` ou `pulou`, para acender a esteira no front |
| `estadoSessao` | `aguardando-confirmacao`, `identificado`, `bloqueado` ou `com-atendente` |
| `confianca` | De 0 a 1, nas camadas 6 a 8 |
| `itensUsados` | Itens da base usados na resposta |
| `transbordo` | `true` quando a conversa foi passada para um atendente |
| `alerta` | `true` quando a mensagem gerou um alerta de conduta ou burla ao RH |
| `custo` | `mensagensBot` (balões enviados) e `llmUsd` (custo real do Claude: resposta, reescrita da pergunta e resumo da memória) |
| `perguntaReescrita` | Só em continuações: a pergunta usada na busca, reescrita pelo Claude ou, sem chave, a pergunta anterior + a atual |
| `llm` | `modo` (`claude`, `roteirizado`, `fallback` ou `orcamento-esgotado`) e, quando houve chamada, modelo e tokens. `chamadas` lista cada chamada ao Claude da mensagem (`{ tipo: "reescrita" \| "resumo" \| "resposta", custoUsd }`): uma resposta da camada 6 pode ter custo por causa do resumo da memória |
| `llmUsada` | `true` quando a camada 7 chamou o gerador, mesmo que a resposta tenha sido descartada e a mensagem tenha terminado na camada 8 |

### Simulação do atendente (`/chat/atendente`)

Esta rota existe só para simular o atendente humano na demonstração. Em produção, quem responde é a equipe de Pessoas, pela ferramenta de atendimento. Ela funciona apenas com a sessão em `com-atendente`; fora disso, devolve 409.

| Corpo | Efeito |
| --- | --- |
| `{ "sessaoId": "...", "acao": "responder", "mensagem": "Olá! Vou verificar." }` | Guarda a mensagem na sessão com autor `atendente` e a devolve |
| `{ "sessaoId": "...", "acao": "encerrar" }` | Volta a sessão para `identificado` e devolve a mensagem do bot "O atendimento foi encerrado. Se precisar, é só escrever sua dúvida." |

A resposta tem o formato `{ sessaoId, estadoSessao, mensagem: { autor, texto, horario } }`.

```powershell
$corpo = @{ sessaoId = $r.sessaoId; acao = 'responder'; mensagem = 'Olá! Vou verificar.' } | ConvertTo-Json
Invoke-RestMethod "$api/chat/atendente" -Method Post -ContentType 'application/json' -Body $corpo

$corpo = @{ sessaoId = $r.sessaoId; acao = 'encerrar' } | ConvertTo-Json
Invoke-RestMethod "$api/chat/atendente" -Method Post -ContentType 'application/json' -Body $corpo
```

## Claude na camada 7

Quando a pergunta é parecida com a base, mas não tem resposta aprovada exata, a camada 7 envia ao Claude até 5 trechos liberados para o perfil (`MAX_TRECHOS`), a memória da conversa e a pergunta. Nenhum dado do perfil é enviado. No lugar do nome da pessoa vai a marca `[NOME]`, trocada de volta na resposta, dentro do servidor (`src/security/own-name.ts`); cargo, nível, contrato, área e unidade só servem para o filtro de público, feito antes no código. O Claude responde só com base nesses trechos e devolve uma confiança.

A chamada usa o LangChain.js: `ChatAnthropic` com `withStructuredOutput` (schema zod com `resposta`, `tema`, `confianca` e `itensUsados`). As travas continuam as mesmas: o Claude só é chamado com item relevante; a resposta só vale se `itensUsados` citar trechos enviados; timeout, limite por minuto, orçamento diário e fallback roteirizado valem para toda chamada. O custo vem do `usage_metadata` de cada resposta.

### Memória da conversa e reescrita da pergunta

- **Memória** (`src/rag/memory.ts`): um `InMemoryChatMessageHistory` por sessão, só com trocas de conteúdo das camadas 6 a 8. Mensagens de identificação (data e dígitos do CPF), comandos, alertas, mensagens do atendente, condução, fora de escopo e dado pessoal nunca entram; a dúvida enviada antes da identificação entra no lugar da mensagem de confirmação. A janela guarda as últimas 6 trocas; as mais antigas viram um resumo curto feito pelo Claude (com chave) ou são descartadas (sem chave). Resposta que usou um item já vencido não vai para o Claude, e o resumo feito com ela também não.
- **Reescrita** (`src/rag/rewrite.ts`): quando a mensagem é continuação ("como falei", "nesse caso", "e quanto", "isso"…), ou começa com "e" ou tem pronome sem tema próprio, o Claude transforma memória + mensagem numa pergunta completa (depois de "perdi meu cartão do vale", "e quanto custa isso?" vira "Quanto custa a segunda via do cartão do vale alimentação?"), com `max_tokens` 80. A busca usa a pergunta reescrita, e a camada 7 a recebe junto com a original. Reescrita que não alcança o limiar de geração é descartada. Sem chave, a esteira usa a concatenação (pergunta anterior + atual), também só em continuações. Assunto novo ("como funciona a PLR?") nunca é reescrito nem concatenado, e quem disse o dia da admissão recebe a resposta já escrita, sem a reescrita.
- O `claude-haiku-5-5` não aceita `temperature` ("temperature is deprecated for this model"), por isso a reescrita não usa temperatura 0. Avaliação em `docs/avaliacao/reescrita-continuacoes.md`; hoje, as perguntas reescritas aparecem no relatório de `avaliar:ponta-a-ponta`.

### Ligar e desligar

1. No [Console da Anthropic](https://platform.claude.com), crie um workspace próprio para este projeto, para separar o gasto e poder revogar a chave sem afetar outros usos.
2. Dentro desse workspace, crie uma chave de API.
3. **Ligar:** coloque a chave em `ANTHROPIC_API_KEY` no `.env` e reinicie a API. O resumo ao subir e o `GET /api/health` passam a mostrar `"llm": "claude"`.
4. **Desligar:** deixe `ANTHROPIC_API_KEY` vazia e reinicie. A camada 7 volta a ser roteirizada.

A chave nunca aparece em log, resposta ou erro, e o `.env` está no `.gitignore`.

### Limites de custo

- **No console:** defina um limite de gasto mensal para o workspace. Quando ele é atingido, a API da Anthropic recusa as chamadas, e a camada 7 cai sozinha para o roteirizado (`llm.modo = "fallback"`).
- **Orçamento diário:** `LLM_ORCAMENTO_DIARIO_USD` (padrão US$ 0,50). O back-end soma o custo real de cada chamada e, ao atingir o valor, usa o roteirizado até a meia-noite de Brasília (`llm.modo = "orcamento-esgotado"`).
- **Proteções extras:** timeout (`LLM_TIMEOUT_MS`) e limite por minuto (`LLM_LIMITE_POR_MINUTO`); em ambos, a resposta sai pelo roteirizado.

**Custo esperado:** cerca de **US$ 0,0006 por resposta** gerada com o Claude Haiku 5.5. Com o orçamento padrão, são cerca de 800 respostas por dia. Respostas das camadas 1 a 6 e 8 não usam o Claude e não custam nada.

## Busca (TF-IDF, embeddings ou híbrida)

As camadas 4 a 8 usam a busca configurada em `RETRIEVER`, pela interface `Retriever` de `src/rag/retriever.ts`. Todas as implementações aplicam o filtro de perfil **antes** de buscar, então nunca devolvem item de outro público.

| `RETRIEVER` | Como funciona | Limiares |
| --- | --- | --- |
| `tfidf` | `TfidfRetriever`: TF-IDF com cosseno sobre a pergunta principal e as variações (`src/pipeline/search.ts`) | `LIMIAR_APROVADA` e `LIMIAR_GERADA` |
| `embeddings` | `EmbeddingsRetriever`: `TransformersEmbeddings` (classe própria em `src/rag/transformers-embeddings.ts`: modelo local com o Transformers.js, formato e5 com `query: ` e `passage: `) num `MemoryVectorStore` do LangChain.js. Cada item vira um documento para a pergunta principal e um por variação (a resposta aprovada fica fora do índice); o resultado fica com o melhor score de cada item | `LIMIAR_APROVADA_EMB` e `LIMIAR_GERADA_EMB` |
| `hibrido` (padrão) | `HybridRetriever`: roda os dois e combina os rankings por Reciprocal Rank Fusion (k=60). Camada 6 só quando o TF-IDF passa de `LIMIAR_APROVADA` e o 1º dele é também o 1º dos embeddings; camada 7 recebe os 3 primeiros da fusão e os seguintes a até `MARGEM_TRECHOS` do 1º (até `MAX_TRECHOS`), e o Claude escolhe; camada 8 sem Claude só quando os dois ficam abaixo dos próprios limiares de geração | Os dos dois buscadores |

Com `embeddings` ou `hibrido` (o padrão), a API indexa a base ao subir e registra o tempo no log: cerca de 3 s com o modelo em cache. **Na primeira vez, ela baixa o modelo de cerca de 470 MB para `.cache/`**, então precisa de internet e de alguns minutos; rode `npm run dev` uma vez antes de uma demonstração. Sem internet e sem cache, o modo `hibrido` sobe só com a busca por palavras (TF-IDF) e registra um erro no log (`running with keyword search only`); a busca híbrida volta quando a API reinicia com o modelo disponível. Com `RETRIEVER=embeddings`, a API não sobe.

**Base substituível** (`src/knowledge/knowledge-base.ts`): itens, temas, pesos do TF-IDF e vetores formam um objeto só, que ninguém altera. A nova base é conferida e montada por inteiro e só então entra em uso, de uma vez. Cada mensagem termina com a base em que começou. Se a nova for inválida ou falhar ao montar, a atual continua e o erro vai para o log. Por enquanto a troca é só uma função interna (`replaceKnowledgeBase`), sem rota nem comando: para mudar o conteúdo, edite os arquivos e reinicie a API.

Em todos os modos, uma mensagem de continuação explícita ("e quanto…", "isso", "nesse caso", "como falei") nunca recebe resposta pronta: vai para a camada 7, como o caso específico.

**Por que o padrão é `hibrido`:** na rodada final (`docs/avaliacao/busca-hibrida.md` e `docs/avaliacao/ponta-a-ponta.md`), o híbrido atendeu os três critérios: nenhuma resposta pronta com o item errado, item certo entregue ao Claude em 97,3% das perguntas com resposta e, de ponta a ponta com o Claude real, as 15 perguntas sem resposta terminando na camada 8. **A busca está congelada até o piloto:** melhorias vêm de conteúdo (variações no `base.json`), não de algoritmo.

Instalação: o projeto não usa mais a opção `legacy-peer-deps`. Ela existia por causa do `@langchain/community`, que declarava dependências opcionais em conflito com o projeto (`zod` 3, `dotenv` 16 e `@huggingface/transformers` 3). O pacote foi descontinuado e removido: o adaptador de embeddings virou a classe `TransformersEmbeddings`, com o mesmo comportamento.

## Como trocar o conteúdo

Todos os arquivos são validados ao subir; se algo estiver fora do formato, a API não sobe e indica o arquivo e o campo com problema. Depois de editar, reinicie a API.

- **`src/data/base.json`:** perguntas e respostas aprovadas. Cada item tem `id` único, `tema` (igual ao nome em `topics.json`), `perguntaPrincipal`, `variacoes` (como o colaborador escreveria no WhatsApp; ajudam muito a busca), `respostaAprovada`, `publico` (contratos, níveis, áreas e unidades que podem receber o item; campo ausente vale para todos), `sensivel` (`true` faz transbordo em vez de responder), `responsavelRevisao`, `revisadoEm` e `observacao` opcional.
- **`src/data/employees.json`:** perfis de demonstração. Mantenha sempre `"ficticio": true` e nunca use dados reais.
- **`src/data/topics.json`:** ordem e situação dos temas (`piloto`, `a-preencher` ou `aguarda-definicoes`). Os temas com conteúdo têm `termos` (sem acento, minúsculas: "vale", "ticket", "plano", "convenio"…). A camada 6 só dá resposta pronta quando a pergunta cita um termo do tema do item, e a regra de dado pessoal só cede à base quando a pergunta cita um termo de algum tema. Ao incluir um tema novo na base, cadastre os termos dele.
- **`src/pipeline/messages.ts`:** todos os textos fixos do bot. Quando o RH enviar o documento de tom de voz, a troca é feita só neste arquivo.

## Limitações conhecidas

- **Similaridade lexical (padrão):** a busca TF-IDF compara palavras. Sinônimos e paráfrases sem palavras em comum não são reconhecidos; em produção, isso seria feito com embeddings semânticos. Por isso, boas `variacoes` na base fazem diferença.
- **Sessões em memória:** sem banco, sessões, alertas e lacunas somem ao reiniciar a API; os bloqueios e o gasto do dia voltam do `estado.json`. As sessões também saem da memória após 2 horas sem uso.
- **Identificação simulada:** a confirmação compara com os dados fictícios de `employees.json`, direto ou pela fonte simulada do RM. O chat não consulta o cadastro real, e quem abre o painel escolhe de qual telefone escreve.
- **Atendimento humano simulado:** o transbordo só muda o estado da sessão; nenhuma pessoa recebe a mensagem.
- **Um único processo:** o bloqueio por perfil, os limites por minuto e o orçamento diário valem por processo: não rode duas instâncias. Só os limites por minuto somem ao reiniciar a API.
