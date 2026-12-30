# Agente de IA de Pessoas · Grupo Flamboyant (back-end)

## Regras de trabalho do agente (obrigatórias)
- O agente só lê e grava arquivos. Não roda nenhum comando: nada de npm, npx, node, tsx, testes, typecheck, lint, build, scripts, servidor, git add, git commit, git push, scp ou ssh. A única exceção é a leitura com `git status`, `git diff` e `git log`. O desenvolvedor roda tudo no terminal; o agente entrega os comandos exatos (PowerShell) para ele rodar.
- Nunca faça commit, push, deploy (Vercel ou outro) nem publique pacotes. O desenvolvedor faz isso manualmente.
- Antes de qualquer alteração em arquivos, explique o que pretende mudar e em quais arquivos, e espere a aprovação. Não crie, edite nem apague arquivos sem aprovação.
- Não leia nem altere o `.env` (o `.env.example` pode ser lido).
- Não suba servidor na porta 3333; o desenvolvedor mantém o npm run dev rodando.
- Ao terminar, liste os arquivos alterados e não faça commit.

## O projeto

API Fastify + TypeScript da demonstração local de um chatbot de RH para WhatsApp. O front-end React fica no repositório irmão `../agente-ia-rh-frontend` e conversa com esta API em `/api`, porta 3333. Todos os dados são fictícios. Detalhes de instalação, variáveis, rotas e esteira estão no `README.md`.

## Idioma do código

- Código inteiramente em inglês, inclusive os termos do negócio: pastas, arquivos, tipos, funções, variáveis, campos e valores dos JSON, rotas, campos e valores da API, variáveis de ambiente, scripts, logs e códigos de erro. Os nomes seguem o [glossário](docs/glossario.md); termo novo entra no glossário antes de entrar no código.
- Em português: comentários, nomes dos testes (`describe` e `it`), documentação, textos ao colaborador e ao RH (mensagens do bot, `message` dos erros, conteúdo da base e nomes dos temas), prompts do Claude, `keywords` dos temas, regex de entrada e comandos digitados pelo colaborador.
- Ficam como estão: CLT, PJ, DP, RM, CPF, os ids dos itens existentes (`va-valor` etc.) e os ids dos perfis de demonstração. Itens novos têm id em inglês.
- Erros da API no formato `{ code, message }`: `code` em inglês, em UPPER_SNAKE (`EMPLOYEE_NOT_FOUND`), e `message` em português.
- A migração é feita em etapas (glossário, seção "Regra de idioma"). Até terminar, o código mistura os dois idiomas: não renomeie fora da etapa em andamento.

## Regras que não mudam sem pedir

- **A base em uso é a única fonte de respostas do agente:** com `KNOWLEDGE_SOURCE=database`, os itens aprovados e no prazo do banco; com `file`, o `src/data/base.json`. **O banco é a fonte oficial.** O arquivo só pode ser usado em desenvolvimento, nos testes e nas avaliações locais, na carga de um banco vazio e, no servidor, numa emergência, por decisão de uma pessoa que troca a variável: ele pode estar atrás do que foi aprovado. A API nunca passa do banco para o arquivo sozinha. O padrão da variável é `file`. O formato do arquivo só muda na etapa dos dados da migração para inglês: campos em inglês e `topicId` ligando o item ao `id` do tema (ver o glossário). Fora disso, não muda sem pedido. A camada 7 só gera com trechos da base liberados para o perfil, não chama o Claude sem item relevante e descarta resposta cujo `itensUsados` venha vazio ou com id não enviado.
- O campo `observacao` dos itens é anotação interna: nunca vai para o Claude, para o chat nem para o `GET /api/base`.
- IA só na camada 7 (Claude Haiku 5.5); as demais camadas são regras e respostas aprovadas.
- Uma única mensagem (balão) por resposta: cada balão tem custo no WhatsApp.
- Textos fixos do bot só em `src/pipeline/messages.ts`.
- Dados de confirmação (CPF, nascimento) nunca saem nas rotas, no log nem no prompt; mensagens da identificação entram no histórico como "(dados de identificação omitidos)". O log do chat não tem nenhum texto da conversa, nem mascarado: o Docker não apaga log por data.
- CPF, telefone e datas do texto do colaborador são mascarados (`src/security/mask.ts`) nas lacunas e na fronteira do Claude (`claude-generator.ts`, só pergunta, pergunta reescrita e perguntas do histórico: trechos da base e respostas do bot têm telefones do RH).
- Data de nascimento e dígitos do CPF do colaborador nunca vão para o Claude, a busca, a memória, o histórico nem `perguntaReescrita`, em nenhum estado. `withoutVerificationData` (`src/security/verification-data.ts`) os retira, sem máscara no lugar, antes da esteira. O texto como foi escrito (`originalMessage`) só serve para a camada 2 conferir os dados, a camada 1 medir o tamanho e para decidir a gravação: nunca usar em busca, memória ou prompt. Mensagem só com os dados, já identificada, recebe `messages.alreadyVerified`, sem chamar o Claude.
- Do perfil, só o primeiro nome vai para o Claude (`ClaudeProfile`, em `claude-generator.ts`). Cargo, nível, contrato, área e unidade ficam no filtro de público: no servidor, o Claude escreveu "Como você é analista, não tenho como calcular o valor". Campo novo só com motivo e com a lista de `test/routes/chat-claude-profile.test.ts` atualizada.
- Bloqueio da identificação **por perfil** (no produto, por telefone), em `src/pipeline/employee-control.ts`: 3 confirmações erradas bloqueiam por `BLOQUEIO_MINUTOS` (padrão 30) em todas as sessões. Sessão nova ou reinício da conversa não libera. O limite de mensagens por minuto (`LIMITE_POR_MINUTO`, padrão 20) também é por perfil; as mensagens do modo atendente não contam e são sempre encaminhadas. `POST /api/chat/desbloquear` existe só para a demonstração; no produto, quem libera é o RH.
- Gasto do dia com o Claude e tentativas/bloqueios por perfil sobrevivem ao reinício (`src/storage/`). A memória é a fonte da verdade; `RuntimeState` restaura ao subir e grava o snapshot a cada mudança, pela interface `StateStorage` (hoje `FileStateStorage` em `ESTADO_ARQUIVO`, padrão `./dados-runtime/estado.json`, pasta no `.gitignore` porque terá identificadores de colaboradores). Gravação atômica (`.tmp` + rename); arquivo ilegível sobe vazio, com aviso e cópia em `.corrompido` (só a mais recente). Na carga, descarta bloqueios vencidos e gastos de outro dia (fuso America/Sao_Paulo). O limite por minuto fica só em memória. Testes e scripts usam `MemoryStateStorage`. Com `DATABASE_URL`, `StateReconciliation` junta o arquivo com o banco no primeiro contato: nas tentativas e bloqueios, vale a mudança mais recente; no gasto, o maior total. A diferença entre o arquivo e o banco nunca vira linha em `llm_usage`, e o gasto da execução atual nunca é somado de novo. O sistema roda em uma única instância: com mais de uma, `isLocked` e o orçamento precisam consultar o banco a cada uso.
- Claude suspenso: só com o banco configurado e sem responder e o `estado.json` perdido ou ilegível, porque o gasto do dia é desconhecido. O atendimento segue com as respostas aprovadas e roteirizadas até o banco voltar ou o dia virar. Sem `DATABASE_URL`, nada é suspenso.
- Lacunas e alertas: listas em memória, que voltam do banco depois de um reinício (sem banco, somem).
- **Lacunas só com dados fictícios.** Até a decisão do RH e do jurídico sobre o prazo de guarda (L-08; os do `.env.example` são provisórios), a tabela `gaps` só pode receber dados fictícios, porque guarda o texto do colaborador, e a máscara não cobre nomes, e-mails nem relatos de saúde.
- O filtro de conduta (`OFFENSES` em `safety-lists.ts`) não muda sem decisão do RH: quem relata uma ofensa gera um alerta contra si (pendência L-15, a resolver antes do piloto).
- Memória da conversa (`src/rag/memory.ts`) só com trocas de conteúdo das camadas 6 a 8: nunca identificação, comandos, alertas, atendente, condução, fora de escopo ou dado pessoal. Reescrita da pergunta (`src/rag/rewrite.ts`) só em continuações e só com chave; sem chave, concatenação.
- Só uma continuação herda a pergunta anterior, os itens ou a última resposta. A regra é uma só, `isFollowUp` (`src/pipeline/conversation.ts`), para a junção (`pipeline.ts`), a reescrita, a camada 7 e o `eval-search.ts`: expressão de continuação, começo com "e" ou pronome, e nunca em assunto de `PEOPLE_SUBJECTS` sem conteúdo na base. Mensagem curta não é sinal de continuação.
- **Admissão até o dia 15: regra provisória (L-16).** Quem diz que entrou até o dia 15 ou antes da compra recebe o texto fixo `messages.earlyAdmission`, sem nenhuma chamada ao Claude (nem reescrita), quando `va-admissao-valor` está entre os itens encontrados. Quem diz que entrou do dia 16 em diante ou depois da compra recebe, nas mesmas condições, a resposta aprovada desse item, como está na base. Toda a regra fica em `src/pipeline/admission-rule.ts`. Não voltar a deixar esses casos com o Claude: ele aplicava a regra de quem entrou depois a quem entrou antes e, no servidor, disse que o proporcional sai no mês da admissão. Quando não dá para saber o lado ("antes do dia 20"), segue com o Claude.
- **Base substituível** (`src/knowledge/knowledge-base.ts`): itens, temas, termos, pesos do TF-IDF e vetores ficam num objeto só, imutável, montado por inteiro antes de valer. `processMessage` lê `currentKnowledgeBase()` uma vez, no começo, e passa a base adiante (`context.knowledge`): camada, busca ou função da esteira nunca lê `currentKnowledgeBase()`, `knowledgeItems` nem `topics` por conta própria. `replaceKnowledgeBase` confere e monta a nova; se falhar, a atual continua e o erro vai para o log. A conversa guarda só os ids da última resposta, conferidos na base da mensagem. Quem troca é só o `KnowledgeSync`, com `KNOWLEDGE_SOURCE=database`.
- **Validade dos itens:** conferida em cada mensagem e em cada pedido a `/api/base` por `currentKnowledgeBase()`, com o dia de Brasília, sem depender do banco; o último dia ainda vale. O vencido é retirado depois da busca (`ExcludingRetriever`), sem recalcular pesos, pontuação nem ordem dos outros; se ele era o 1º, nenhum outro vira resposta pronta. Os pesos só mudam com a troca da base inteira. Cada troca da memória e o resumo guardam o menor prazo dos itens usados (`validUntil`): a esteira só lê a memória por `asOf(today, knowledge.versions)`, que omite o que venceu.
- **Versão antiga nunca vai para o Claude.** Cada troca da memória e o resumo guardam a marca do conteúdo (`versionMark`) de todo item de onde o texto pode ter saído (`itemVersions`): os usados, os outros trechos enviados e os das respostas anteriores que foram junto. Se um deles mudou ou saiu da base, `asOf` omite a resposta, ou o resumo inteiro. Texto novo que vá para a memória precisa guardar os itens dele. Conversa gravada sem `itemVersions` volta sem as respostas.
- Camada 7 com LangChain (`ChatAnthropic` + `withStructuredOutput`). Toda chamada ao Claude (resposta, reescrita, resumo) passa por orçamento, limite por minuto e timeout, e o custo vem do `usage_metadata` (que já inclui os tokens de cache em `input_tokens`). O `claude-haiku-5-5` não aceita `temperature`.
- **A busca está congelada até o piloto.** Padrão `RETRIEVER=hibrido` (critérios e resultados em `docs/avaliacao/busca-hibrida.md` e `ponta-a-ponta.md`). Novas melhorias devem vir de conteúdo (variações no `base.json`), não de algoritmo: não mexer em limiares, fusão, regra da camada 6 ou índice sem pedido explícito e sem rodar `npm run avaliar:busca` e `npm run avaliar:ponta-a-ponta`.
- Todos os buscadores aplicam o filtro de perfil antes da busca, nunca depois. No híbrido, as decisões das camadas 6 a 8 vêm das marcações `aprovado` e `relevante` do buscador (`passaAprovada`/`passaGerada` em `src/pipeline/search.ts`).
- Camada 6 conservadora: no híbrido, só com o mesmo 1º lugar no TF-IDF e nos embeddings; em todos os modos, continuação explícita e caso específico vão para a camada 7. Meta: nenhuma resposta pronta com o item errado.
- Dado pessoal (camada 4) roda antes das camadas 6 e 7, por regra explícita (`DADO_PESSOAL` em `safety-lists.ts`: salário, holerite, contracheque, saldo de férias, banco de horas da pessoa, descontos do mês, 13º, PLR, adiantamento). Só cede à base quando a pergunta cita um termo de tema (`topics.json` → `termos`), nunca por similaridade: no híbrido, "qual o valor do meu salário?" tinha score máximo no item do vale.
- Trava da camada 6: resposta pronta só quando a pergunta cita o tema do item (`mencionaTema`). Tema novo na base precisa de `termos` em `topics.json`: sem eles, ou com tema inexistente, a subida falha (`verificarTemas` em `src/data/loader.ts`). Erros de formato em `base.json` e `employees.json` mostram o id e a posição (ex.: "item va-valor [12].revisadoEm").
- Logs: `modoLlm` e tokens só quando a camada 7 foi usada (`nao-usada` nas outras), em `camposDoLog` (`src/routes/chat.ts`).
- Falha de chamada ao Claude sempre passa pelo `LlmMonitor` (`src/pipeline/llm-monitor.ts`): log de erro com o tipo e o status, no máximo uma vez por minuto, e aviso quando volta. Nunca registrar o erro em si: ele tem os cabeçalhos e o texto da API.
- `LLM_MAX_TOKENS` padrão 800: com 400, respostas longas cortavam a saída estruturada.
- O índice dos embeddings tem só pergunta principal e variações (sem a resposta aprovada).
- A camada 7 tira a saudação do começo da resposta do Claude quando a conversa já começou (`removerSaudacaoInicial`).
- Trechos da camada 7: os 3 primeiros relevantes e os seguintes a até `MARGEM_TRECHOS` (0,05) do 1º, até `MAX_TRECHOS` (5), em `dentroDaMargem` (`src/pipeline/search.ts`). A oferta de atendente só sai na camada 8 e quando o Claude devolve confiança abaixo de 0,7; o prompt proíbe o Claude de oferecer.
- `llm.chamadas` no `/api/chat` detalha cada chamada ao Claude (reescrita, resumo, resposta): o resumo da memória pode custar numa resposta da camada 6.
- Embeddings locais em `TransformersEmbeddings` (`src/rag/transformers-embeddings.ts`), classe própria que substituiu o adaptador do `@langchain/community` (descontinuado; não voltar a usar). Lote de 512, pooling "mean", normalização e troca de quebra de linha por espaço são os mesmos do adaptador: mudar qualquer um pode mudar os vetores, e a busca está congelada.
- O projeto não usa mais `legacy-peer-deps`: a opção existia por causa das dependências opcionais do `@langchain/community`, já removido. Se o `npm install` acusar conflito de versões, resolva o conflito em vez de voltar com a opção.
- Condução da conversa, fora de escopo e dado pessoal não geram lacuna nem contam para o transbordo automático.
- "Quero falar" e "não entendi" (só a frase inteira) e a segunda mensagem seguida não entendida só oferecem o atendente: nunca transferem sozinhas. A segunda é reconhecida pelo texto da última resposta no histórico: mudar o começo de `messages.notUnderstood` só afeta as conversas já abertas. "Quero saber", sem dizer o quê (`isIncompleteRequest`), nunca chama o Claude.

## Mapa do código

- `src/pipeline/pipeline.ts`: orquestra as 8 camadas (`src/pipeline/layers/`).
- `src/pipeline/employee-control.ts`: tentativas, bloqueio e mensagens por minuto de cada perfil.
- `src/pipeline/identification.ts`: quem é a pessoa, pelo RM ou pela lista fictícia. `identities.ts`: quem já confirmou, só em memória. `incomplete-profile.ts`: pergunta que depende de contrato ou nível desconhecido.
- `src/security/identity.ts` e `own-name.ts`: identificador opaco e nome vindo do RM.
- `src/storage/`: interface do estado persistido, implementações em arquivo e em memória, `RuntimeState` (carga e gravação) e `StateReconciliation` (conciliação com o banco).
- `src/pipeline/records.ts`: alertas, lacunas e gasto por chamada, gravados na mesma transação da conversa. `src/database/`: único lugar que acessa o banco.
- `src/pipeline/conversation.ts`: sinais de continuação, caso específico e temas sem lacuna.
- `src/pipeline/admission-rule.ts`: quem disse que entrou até o dia da compra mensal (regra provisória) ou depois dela.
- `src/knowledge/`: base em uso, montagem e troca (`knowledge-base.ts`), termos dos temas (`topic-keywords.ts`), leitura do banco (`knowledge-sync.ts`), cópia local (`knowledge-copy.ts`), vetores no banco (`stored-embeddings.ts`), conteúdo das versões (`version-content.ts`) e, só para os comandos, carga (`knowledge-load.ts`), conferência (`knowledge-check.ts`), comparação (`knowledge-compare.ts`) e rascunhos e aprovação: comandos (`knowledge-manage.ts`), regras (`knowledge-versions.ts`) e prévia (`knowledge-preview.ts`).
- `src/rag/`: interface `Retriever` com `TfidfRetriever` e `EmbeddingsRetriever` (LangChain, `MemoryVectorStore`, modelo e5 local), índice e embeddings. `RETRIEVER` escolhe o buscador; cada um tem os próprios limiares.
- `src/pipeline/generator.ts`, `claude-generator.ts`, `system-prompt.ts`: camada 7 (resposta, reescrita e resumo).
- Testes do Claude usam `test/helpers/fake-chat.ts` (modelo de chat falso no formato do LangChain), nunca a rede.
- `src/rm/`: consulta ao TOTVS RM: contrato (`rm-source.ts`), SQL (`query-catalog.ts`), conexão (`rm-connection.ts`), fontes (`sqlserver-source.ts` e `simulated-source.ts`), tradução das linhas (`vacation-rows.ts`, `benefit-rows.ts`, `payment-rows.ts`, `thirteenth-rows.ts` e `identity-rows.ts`), celular (`phone.ts`), contrato e nível (`employee-profile.ts`), acesso do chat (`chat-source.ts`), respostas (`vacation-reply.ts`, `benefit-reply.ts` e `payment-reply.ts`), log e health (`monitored-source.ts`) e comando `rm:check` (`rm-check.ts`).
- `src/routes/`: rotas HTTP. `src/data/`: base, perfis e temas (validados ao subir).

## Banco de dados e Docker

- Nunca usar, sugerir nem documentar `docker compose down -v` ou `docker volume rm` neste projeto: esses comandos apagam o banco de dados. Para parar o sistema, usar só `docker compose down`.
- A API usa o usuário `agente_rh_app`, que só lê e grava dados. O `agente_rh` é administrador e fica só para as migrations: nunca usar na API. As permissões ficam em `prisma/app-user.mjs`, que roda depois das migrations e já vale para tabelas novas do schema `public`.
- A conexão (`src/database/database.ts`) volta sozinha depois de uma queda. Antes de usar o banco, consultar `isDatabaseAvailable()` e ainda assim tratar a falha: a queda pode levar até 30 segundos para ser percebida.
- Toda mudança no `prisma/schema.prisma` exige uma migration nova em `prisma/migrations/`, com o mesmo resultado. Nunca alterar nem apagar uma migration já publicada: para corrigir, criar outra.
- Base no banco (`knowledge_items`, `knowledge_item_versions`, `knowledge_variations`, `embedding_models`, `knowledge_embeddings`), usada no atendimento só com `KNOWLEDGE_SOURCE=database`:
  - `KnowledgeSync` confere as versões a cada verificação do banco (30 segundos) e troca a base inteira. Base vazia, inválida ou com hash errado nunca substitui a atual nem a cópia. Na subida: banco ou cópia (`knowledge-base.json`, na pasta do `ESTADO_ARQUIVO`), nunca o `base.json`.
  - Sem confirmação do banco, a base vale por `KNOWLEDGE_COPY_MAX_AGE_HOURS` (padrão 72), na memória e na cópia, contadas da última confirmação. Depois, ou sem cópia válida, a API usa `unavailableKnowledge`, sem nenhum item: responde "sem informação", registra erro e mostra `source: "none"` no `/api/health`. Identificação, comandos e atendente não dependem da base.
  - Conteúdo muda só pelo comando `knowledge:manage`: rascunho, prévia e aprovação por duas pessoas diferentes. Nunca criar rota HTTP para isso nem pôr nome de pessoa no código: quem aprova no RH ainda não foi definido.
  - Um rascunho nunca chega à API: `PrismaPublishedKnowledgeRepository` só lê `approved`, e só os comandos usam o `KnowledgeVersionRepository`.
  - A prévia, a aprovação e a inativação rodam as 94 perguntas no híbrido, com os limites de `search-limits.ts`. Limite descumprido só passa com `--override-limits`, e o motivo fica no histórico. A aprovação e a inativação conferem, na transação, se a base e a versão são as da prévia.
  - Na prévia, a pergunta que esperava um item fora da base (`expectedItemMissing`) só acerta com "sem certeza"; resposta pronta com outro item sempre descumpre um limite. A avaliação local não usa essa regra: todo item esperado está no `base.json`.
  - `inactivate --skip-preview` é a saída de emergência: nunca carrega o modelo nem roda as perguntas, e o motivo fica em `previewSkipReason`, separado do motivo do limite. As outras travas continuam. Não existe na aprovação.
  - `discard` só apaga rascunho, e só com `--confirm`.
  - A ordem dos itens (`position`) e das variações é a do `base.json` e desempata a busca: nunca ler a base sem ela.
  - Os vetores do banco só valem para o modelo que gera o mesmo vetor para a frase fixa (`PROBE_TEXT`). Mudar a frase faz todos serem gerados de novo.
  - A API só grava vetores, nunca conteúdo. Os temas e os termos continuam no `topics.json`.
  - Antes de ligar `database`, e depois de mexer na leitura, rodar `knowledge:compare`: só lê e exige a mesma base do arquivo. Depois da primeira aprovação no banco, a diferença para o arquivo é esperada.
  - A carga (`knowledge:load`) nunca roda na subida e só grava com `--write`; `knowledge:check` só lê.
  - A carga serve só para um banco vazio ou para itens nunca alterados fora dela: com qualquer versão `manual` no histórico, inclusive rascunho, o item não é sobrescrito. Também não inativa item que saiu do arquivo, e grava tudo numa transação só.
  - As travas (uma aprovada por item, responsável e data, autor diferente de quem aprovou, versão aprovada que não muda) ficam nas migrations `knowledge_base`, `knowledge_approval` e `knowledge_inactivation`: o Prisma não as representa, e um `prisma migrate dev` pode propor apagar o índice parcial. Nunca aceitar.
  - A aprovação registrada como "carga inicial do base.json" vale só para a homologação: não é aprovação do RH.
  - Não têm dados de colaborador: ficam fora da exclusão por prazo.
- Publicação da API no servidor: `scripts/deploy.sh` (`docs/publicacao.md`, seção 4). Só roda no `gfl-shf-vm093`, não volta de versão sozinho e nunca mostra o `.env`.
- Exclusão por prazo (`src/retention/`, com o acesso às tabelas em `src/database/prisma-retention-repository.ts`):
  - Nunca criar prazo padrão no código nem afrouxar os mínimos de `policy.ts`: com qualquer `RETENTION_*` ausente ou inválida, nada é excluído e a API continua no ar. O compose passa as variáveis com `:-`, para não falhar.
  - `simulate` não muda nada: nem banco, nem memória, nem arquivo.
  - Tabela nova com dados de colaborador precisa entrar na rotina, com prazo próprio. O que estiver em memória ou no `estado.json` sai junto, ou volta para o banco no reinício.
  - O log e o `/api/health` só têm quantidades e situação, nunca dados de colaborador.
  - Backup às 2h (`scripts/backup.sh`), exclusão às 3h: sempre nessa ordem.
- Dados pessoais no banco (`src/security/storable-text.ts` e `src/pipeline/conversation-persistence.ts`):
  - Todo texto do colaborador e do atendente é gravado já mascarado por `maskPersonalData`. Nunca gravar o texto original, nem no JSON do estado.
  - A mensagem de confirmação, a data de nascimento e os dígitos do CPF nunca são gravados, nem mascarados. Na dúvida, não gravar.
  - Mensagens do colaborador antes da confirmação não têm registro nenhum em `messages`. A dúvida pendente fica no estado, se for segura, e só entra na tabela quando é respondida.
  - Depois da identificação, a mensagem com dado de confirmação vira um registro com `[MENSAGEM NÃO GRAVADA]`, o autor e o horário. Esse texto nunca vai para o estado, a memória ou o Claude.
  - A tabela `alerts` nunca guarda texto, só a ligação com a mensagem. O trecho da rota vem de `messages`; sem ela, é `[MENSAGEM NÃO GRAVADA]`. Alerta de identificação nunca tem ligação.
  - Lacuna com dado de confirmação não é registrada.
  - Avisos de falha do banco levam só o tipo e o código do erro: a mensagem do erro pode conter o texto da conversa.

## TOTVS RM

- Só leitura. Da esteira, só a identificação (`src/pipeline/identification.ts`) e a camada 4 usam `src/rm/`: `test/rm-query-catalog.test.ts` confere quem importa.
- **O chat só usa a fonte simulada.** A trava fica só em `chatSource` (`chat-source.ts`), por onde passam a identificação, as consultas aos dados e `canQueryOwnData`: com `none` ou `sqlserver`, nenhuma consulta e a identificação pela lista fictícia. Não liberar `sqlserver` enquanto o painel não tiver login.
- Identificação pelo RM (`src/pipeline/identification.ts` e `identities.ts`):
  - O perfil escolhido só diz de qual celular a mensagem veio. A coligada e a chapa das consultas vêm da confirmação (`rmKey`), nunca do perfil. Só vínculo ativo; a exceção é o prestador avulso (U com tipo O).
  - Quem confirmou fica só na memória, por `RM_VERIFICATION_TTL_HOURS` (padrão 24). Depois do prazo ou de um reinício, pede os dados de novo e a conversa continua. Se for outra pessoa no mesmo celular (`personId`), começa outra conversa.
  - Telefone, chapa, CPF, nascimento e nome vindos do RM nunca vão para banco, arquivo ou log. No lugar do telefone e da pessoa fica o `opaqueId` (HMAC com a `IDENTITY_SECRET`); no lugar do nome, `[NOME]` (`own-name.ts`), que volta como o primeiro nome só no uso. As rotas mostram o id do perfil (`toProfileId`).
  - `IDENTITY_SECRET`: obrigatória com `simulated`, com pelo menos 32 caracteres, conferida no `buildApp` e não no `env.ts`: o `rm:check` não depende dela. O erro nunca mostra o valor. Trocá-la desliga os registros antigos.
  - RM fora do ar nunca conta como tentativa errada. Mais de uma pessoa com os mesmos dados: não identifica. Mais de um vínculo: sem `rmKey`, nenhum dado é consultado.
  - Contrato e nível só saem das listas de `employee-profile.ts`: na dúvida, ficam vazios, e a pergunta que depende deles recebe `messages.unknownRule` (`incomplete-profile.ts`), sem Claude, lacuna nem transbordo. Nunca supor um deles.
  - A saudação antes da confirmação não diz o nome, com qualquer `RM_SOURCE`.
  - `rm:check identity` nunca aceita os dados no comando nem mostra nome, chapa, telefone ou CPF.
- **Pendência da etapa 7.7, não implementada:** os dados com `isSalaryLinked` vão exigir uma confirmação feita há no máximo 30 minutos, mesmo dentro das 24 horas. `Identity.verifiedAt` existe para isso: não tirar.
- Férias no chat: o reconhecimento (`src/pipeline/vacation-question.ts`) é uma lista fechada de palavras, sem IA. Na dúvida, não consulta. Palavra nova entra com teste nos dois sentidos, e nunca palavra que possa indicar outra pessoa, regra geral ou outro assunto.
- Pedido para marcar férias (`src/pipeline/vacation-booking.ts`): também é lista fechada, com qualquer `RM_SOURCE`, sem consultar o RM, sem lacuna e sem contar para o transbordo. O texto nunca cita nem confirma a data que a pessoa escreveu. "Quero marcar", sem citar férias, só vale logo depois de uma resposta sobre elas (`PRIVATE_QUESTIONS.vacation` no histórico), nunca depois de benefícios.
- Benefícios no chat (`src/pipeline/benefit-question.ts`): as mesmas regras das férias, com uma lista fechada por assunto. "Qual o valor do vale?", sem a primeira pessoa, é da base.
- Nas frases do RM (chat e `rm:check`), nunca só "vale": são três benefícios, vale alimentação (mercado), vale refeição (restaurante) e vale transporte. `test/rm-texts.test.ts` confere. A exceção é a pergunta `whichAllowance`.
- Quem escreve só "vale" recebe a pergunta "qual vale?", sem consulta ao RM, sem lacuna e sem contar para o transbordo. As respostas curtas ("alimentação", "vt", "os dois") só valem na mensagem seguinte (`findAllowanceChoice`), reconhecida pela marca `which-allowance` no histórico, que volta depois de um reinício. Com `none` ou `sqlserver`, nada disso existe (`canQueryOwnData`). Quem diz qual vale recebe só ele.
- "Quais são os meus benefícios?" (`all`) mostra tudo o que aparece na folha, sem total: há créditos e descontos misturados. Com `none` ou `sqlserver`, vale a lista de benefícios da camada 7.
- Benefícios são lidos pelo código do evento, nunca pela descrição, que muda entre empresas. O valor do seguro de vida não sai de `benefit-rows.ts`: quem pergunta o valor ou o desconto (`life-insurance-amount`) só fica sabendo se ele consta. Nenhum texto diz que a pessoa não tem direito. A assiduidade tem a marca `isSalaryLinked` para uma trava futura: não tirar.
- Continuação de uma resposta do RM ("e refeição?", "e o INSS?"): `findOwnDataFollowUp`, em `src/pipeline/own-data-question.ts`. Só na mensagem seguinte a uma resposta de férias, benefícios ou pagamento, com "e" no começo, todas as palavras na lista fechada e um assunto só. Nunca pôr na lista um nome, "quando", "quanto" ou palavra de outro assunto.
- Dúvidas escritas antes da identificação (`src/pipeline/pending-questions.ts`):
  - As perguntas do RM são guardadas mesmo com uma palavra só ("meu salário", "vale"): `findAnswerableOwnData`, na camada 4, usada pela camada 2 e por esse arquivo, que nunca importam `src/rm/`.
  - Depois da confirmação, responde a última que o agente entende e cita as outras só pelo assunto, nunca com um valor. O assunto do RM tem nome fixo (`messages.ownDataTopic`), nunca o da busca: o salário já apareceu como "Plano de Saúde".
  - As citadas ficam em `offeredQuestions`. "Sim" põe a dúvida no lugar da mensagem, no histórico e no banco. Só vale na mensagem seguinte ou depois da resposta a "qual vale?", e se perde quando os dados são pedidos de novo. No estado, valem as regras de gravação das pendentes.
- Pagamento e cadastro no chat (`src/pipeline/payment-question.ts`): as mesmas regras, com uma lista fechada por assunto. "E quando eu recebo?" não é reconhecida: pode continuar uma pergunta sobre o vale.
  - Salário só com `CODRECEBIMENTO` M, FGTS só com `CODTIPO` N ou R e totais só se a conta fecha (`payment-rows.ts`). Valor ausente nunca vira zero. O tipo de contrato não sai da tradução.
  - 13º (`thirteenth-salary`): consulta própria, com o texto gravado e a marca de pagamento. Só parcelas pagas, do ano mais recente com pagamento: nunca calcular nem estimar a que falta. Parcela sem identificação, repetida ou com conta que não fecha torna o ano inteiro "não consigo mostrar com segurança". O número 13 só é o 13º depois de "de", "do", "o" ou "meu", ou antes de "salário": "dia 13" é uma data.
  - Agência e conta nunca são consultadas nem mostradas. Coluna nova da `PFUNC` ou da `PPESSOA` só com pedido: `test/rm-query-catalog.test.ts` confere.
  - Salário, totais, INSS, Imposto de Renda, FGTS, banco e 13º têm a marca `isSalaryLinked`: não tirar.
  - Quem cita esses assuntos sem ser reconhecido (`findUnrecognizedPayment`) não consulta: recebe `messages.ownDataOnly` só quando a pergunta parece ser sobre outra pessoa (`seemsAboutAnotherPerson`) e, nos outros casos, `messages.unclearPayment`. Regra geral, reclamação, ofensa e pergunta com tema da base seguem a esteira.
  - `messages.personalDataNotCovered` substitui `personalData` só quando `canQueryOwnData`, nas camadas 4 e 7. A camada 7 lê `context.canQueryOwnData`: nunca importa `src/rm/`.
- A pergunta de férias, de benefícios ou de pagamento e a resposta nunca vão para o Claude, a memória, a reescrita ou o resumo. A resposta com dados só sai no retorno do `/api/chat`: no histórico e no banco fica o texto `stored` do assunto (`storedReply`), e a pergunta vira a marca do assunto em `PRIVATE_QUESTIONS` (`privateQuestion`). A tabela `messages` guarda a pergunta, mascarada: nunca ler essa tabela para montar a conversa. Assunto novo do RM usa os dois campos, com marca própria.
- Período não calculado aparece sem número, data nem motivo: pode envolver faltas.
- SQL do RM só em `query-catalog.ts`, como constante e com parâmetros tipados. Nenhuma função aceita SQL livre. Os SQLs de férias, de benefícios, de pagamento, do 13º e da identificação foram entregues prontos: não alterar sem pedido. Tabela nova entra em `RM_TABLES` e na conferência de acesso.
- Nunca consultar sem a conferência de acesso do pool em uso. Usuário que pode gravar, ou conferência que falha, é `unavailable`. O `rm:check` usa a mesma fonte, sem caminho alternativo.
- Falha do RM é resultado (`unavailable`), nunca erro lançado. `not-found` é "nenhum período encontrado", e não "a pessoa não existe". Dia não calculado é `null`: nunca trocar por zero.
- O log só tem assunto, resultado, motivo e duração. O erro do driver nunca sai de `rm-connection.ts`: ele cita o servidor e o usuário. Nenhuma resposta do RM vai para banco, arquivo ou cache.
- Nunca escrever IP, servidor, usuário, senha ou chapa real em arquivo. Dados simulados só na coligada fictícia 99.
- Com `RM_SOURCE=sqlserver` e um dado do banco faltando, a API não sobe.

## Testes e qualidade

- `npm test`, `npm run test:rotas`, `npm run test:cobertura` (meta de 80% das linhas). Os testes nunca chamam o Claude de verdade e usam `RETRIEVER=tfidf`.
- `npm run test:rag` testa o buscador por embeddings com o modelo real (baixa para `.cache/`).
- `npm run avaliar:busca` mede a busca sobre `test/evaluation/perguntas.json`. Antes de trocar o buscador padrão ou mexer em limiares, rode a avaliação e registre em `docs/avaliacao/`. Limiares se escolhem pela distribuição do conjunto, não por pergunta.
- Avaliações (`src/evaluation/`): `avaliar:busca` não usa o Claude e falha se um limite de `search-limits.ts` for descumprido ou se uma das 94 perguntas mudar de 1º lugar, similaridade ou decisão em relação a `test/evaluation/search-reference.json`, em qualquer dos três modos. Nunca baixar um limite nem regravar a referência (`npm run eval:search-reference -- --replace`) só para passar: ela só muda junto com uma mudança pedida na busca ou no conteúdo. `avaliar:ponta-a-ponta` usa o Claude de verdade, só com `--confirm`, e para antes de `--max-cost-usd`. As duas usam sempre o `base.json`. Nenhuma lê nem grava no banco, nem grava no `estado.json`, nem roda com `npm test`: `isolateEnvironment` vem antes de qualquer import que leia o `env.ts`. O texto é conferido por regras fixas, nunca por outro modelo. Falha conhecida (`knownFailure`, em `cases.ts`) não reprova: ao corrigir, tirar a marca. Hoje não há nenhuma. Os casos de texto fixo rodam nas duas avaliações, sem custo.
- Testes de rota em `test/routes/`, um arquivo por rota, com o helper `test/helpers/app.ts`.
- Redes de segurança da migração para inglês, que não podem ser afrouxadas para fazer um teste passar:
  - `test/routes/api-contract.test.ts` fixa o conjunto exato de chaves de cada resposta da API. Mudança de contrato atualiza esse teste e o front no mesmo passo.
  - `test/prompt-contract.test.ts` confere se o prompt de sistema cita o nome da ferramenta, os campos da saída e os temas internos do esquema.
  - `test/env-example.test.ts` confere se o `.env.example` tem as mesmas variáveis do `env.ts`.
  - `src/legacy-env.ts` lista os nomes antigos de variáveis e avisa no log da subida quando o ambiente ainda usa um deles.
- Linha de base da migração (testes, busca e ponta a ponta) em `docs/avaliacao/linha-de-base-migracao.md`. A busca precisa continuar idêntica a cada etapa.
- Documentação de qualidade (ISTQB/ISO 25010) em `docs/qualidade/`. Ao mudar a esteira, as rotas ou a base, atualize o catálogo de testes e a matriz de rastreabilidade.
- Antes de commitar: `npm run typecheck`, `npm run lint` e `npm test` sem erros.
