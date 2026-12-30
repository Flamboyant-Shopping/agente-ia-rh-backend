# QA1 · Revisão do recurso

| Campo | Valor |
| --- | --- |
| Produto | Agente de IA de Pessoas (demonstração local) |
| Empresa | Grupo Flamboyant · TI, área demandante Pessoas e Cultura Organizacional |
| Recurso em teste | Atendimento do colaborador pela esteira de 8 camadas e rotas da API |
| Técnica | Teste estático (revisão da documentação e do código) |
| Base revisada | README do back-end e do front-end, CLAUDE.md do front-end, `src/` do back-end, testes existentes |
| Data | 22/10/2026 |

## 1. Objetivo da revisão

Descrever o recurso como ele está implementado hoje, servindo de base de teste (*test basis*) para o Plano de Teste (QA2) e o Catálogo de Testes (QA3). Onde a documentação não responde, a dúvida fica registrada como Lacuna em vez de suposição.

## 2. Descrição atualizada do recurso

### 2.1 Visão geral

O Agente de IA de Pessoas é um chatbot de RH pensado para o WhatsApp. Na demonstração, o canal é simulado por um celular no front-end React (porta 5173), que envia cada mensagem à API Fastify (porta 3333). A API passa a mensagem por uma esteira de 8 camadas: a primeira camada que resolve responde e as seguintes são puladas. A IA (Claude Haiku 5.5) só atua na camada 7; as demais camadas usam regras e respostas aprovadas.

Os dados são fictícios: 5 perfis (`ana`, `bruno`, `carla`, `diego` e `nao-cadastrado`), a base de conhecimento em `src/data/base.json` (16 itens, temas Vale Alimentação / Refeição e Plano de Saúde) e 9 temas em `src/data/temas.json`. Não há banco de dados: sessões, alertas, lacunas e o gasto do dia ficam em memória.

### 2.2 Funcionalidade por camada

| Camada | Comportamento observado no código |
| --- | --- |
| 1. Recepção e controle | Recusa mensagem vazia (só espaços), com mais de 500 caracteres ou acima de `LIMITE_POR_MINUTO` (padrão 20) mensagens no último minuto do perfil (em qualquer sessão; as do modo atendente não contam). Com o atendente ativo, não responde nada. Responde com orientação e não registra nada. |
| 2. Identificação | Número não cadastrado é bloqueado. Para o cadastrado, a 1ª mensagem pede data de nascimento e 3 primeiros dígitos do CPF. Até 3 dúvidas enviadas antes da confirmação ficam pendentes; a mais recente é respondida no mesmo balão da confirmação e as outras são lembradas pelo tema. Mensagem que não parece confirmação não consome tentativa. As confirmações erradas se acumulam por perfil. Na 3ª, o perfil fica bloqueado por `BLOQUEIO_MINUTOS` (padrão 30) em todas as sessões e um alerta `identificacao` é registrado com os dígitos mascarados. Enquanto bloqueado, qualquer mensagem do perfil recebe só a mensagem de bloqueio. |
| 3. Atendimento humano ativo | Com a sessão em `com-atendente`, o bot não responde dúvidas. Toda mensagem do colaborador é encaminhada com `respostas: []`, sem aviso, mesmo acima do limite por minuto (que só registra um aviso no log). Ofensa e burla geram alerta, mas a mensagem segue para o atendente. "encerrar atendimento" devolve a conversa ao bot. |
| 4. Comandos e mensagens padrão | Saudação, agradecimento, frases de condução ("tenho outra dúvida"), ciência ("ok", "entendi"), pedido de atendente (transbordo), "sair" (apaga a sessão) e pedido de dado pessoal (salário, holerite, saldo de férias, banco de horas, descontos do mês). A resposta de dado pessoal só vale quando nenhum item da base passa do `LIMIAR_APROVADA`. Com o RM simulado, os dados ligados ao salário exigem uma confirmação de até 30 minutos. Pedido de dados de outra pessoa é recusado; do terceiro em diante, com aviso, e um alerta só por conversa. |
| 5. Filtro de segurança | Ofensa ou assédio (alerta `conduta`), burla (alerta `burla`) e fora de escopo (esportes, entretenimento, notícias, clima, política, receitas) sem alerta e sem lacuna. |
| 6. Respostas aprovadas | Busca TF-IDF entre os itens liberados para o perfil. Com similaridade a partir de 0,55, devolve a resposta aprovada com uma abertura pelo nome. Item sensível faz transbordo. Pergunta com dados do próprio colaborador (números, datas, "eu entrei", "no meu caso") ou continuação da conversa passa para a camada 7. |
| 7. Resposta gerada | Só roda com ao menos um item liberado, não sensível, com similaridade a partir de 0,25 (ou os itens da última resposta, quando a mensagem é continuação). Sem item, não chama o Claude. Envia até 5 trechos e as 4 últimas trocas, sem nenhum dado do perfil: no lugar do nome vai `[NOME]`, trocado de volta na resposta. Descarta resposta com confiança abaixo de 0,5 ou com `itensUsados` vazio ou fora dos trechos enviados ("resposta sem base"). Quando o Claude classifica a mensagem como condução, fora de escopo ou dado pessoal, a resposta usa o texto fixo de `mensagens.ts`. Sem chave, usa o gerador roteirizado. |
| 8. Sem certeza | Pergunta de conteúdo (3 palavras significativas ou mais) registra lacuna e oferece atendente. Na 2ª lacuna seguida, faz transbordo automático. Mensagem curta só pede mais detalhes. |

### 2.3 Interação

- Cada resposta do bot é um único balão, porque cada mensagem tem custo no WhatsApp. A confirmação de identidade e a resposta à dúvida pendente saem juntas.
- O colaborador é tratado pelo primeiro nome; quando a resposta vai no balão da confirmação, o nome não se repete.
- A busca é lexical: sinônimos sem palavras em comum não são reconhecidos. As `variacoes` da base compensam isso.
- A conversa tem contexto só nas continuações ("nesse caso", "como falei", "e onde...?"): se a busca falha, ela é refeita juntando a pergunta anterior ou reaproveita os itens da última resposta. Assunto novo, mesmo curto, não herda nada.

### 2.3.1 Memória e reescrita (camada 7)

Atualizado no commit "RAG: memória da conversa e reescrita da pergunta". A camada 7 usa o LangChain (`ChatAnthropic` com saída estruturada). Cada sessão tem uma memória (`InMemoryChatMessageHistory`) só com trocas de conteúdo das camadas 6 a 8, com janela de 6 trocas e resumo das antigas quando há chave. Em continuações, o Claude reescreve a pergunta para a busca (`perguntaReescrita` na resposta do `/api/chat`); sem chave, a esteira concatena a pergunta anterior. O custo soma resposta, reescrita e resumo. Achado: o modelo atual não aceita `temperature`, então a reescrita varia entre execuções (ver `docs/avaliacao/reescrita-continuacoes.md`).

### 2.3.2 Busca híbrida

Atualizado no commit "RAG: busca híbrida". `RETRIEVER=hibrido` combina TF-IDF e embeddings por Reciprocal Rank Fusion (k=60), com o filtro de perfil antes de cada busca. Camada 6 só com TF-IDF acima do limiar de aprovada e concordância dos embeddings; camada 7 com os 3 primeiros da fusão; camada 8 sem Claude só com os dois abaixo dos limiares. O padrão continua `tfidf`: o híbrido não atendeu os critérios de hit@3 (≥ 95%) e de barrar todas as perguntas sem resposta. A camada 7 também passou a tirar a saudação do começo das respostas na conversa já iniciada.

### 2.3.3 Rodada final do RAG (busca congelada)

Atualizado no commit "RAG: camada 6 conservadora e avaliação de ponta a ponta". O padrão passou a ser `RETRIEVER=hibrido`.
- **Camada 6 conservadora:** no híbrido, mesmo 1º lugar nos dois buscadores; continuação explícita nunca recebe resposta pronta. Resultado: 0 respostas prontas erradas.
- **Base:** 36 variações novas com sinônimos.
- **Avaliação de ponta a ponta** com o Claude real (`npm run avaliar:ponta-a-ponta`): 15/15 sem resposta na camada 8, 18/20 com o item certo, cerca de US$ 0,005 por rodada.

Achados da avaliação de ponta a ponta, corrigidos:
- `LLM_MAX_TOKENS` 400 cortava respostas longas;
- "quanto eu ganho de vale" e "como funciona o banco de horas" caíam na mensagem de dado pessoal.

A busca fica congelada até o piloto.

### 2.3.4 Correções do teste manual

Atualizado no commit "Correções do teste manual: dado pessoal antes da camada 6 e regras do prompt".

Problema grave: "Qual é o valor do meu salário?" recebia na camada 6 a resposta aprovada do valor do vale.
- **Causa:** a regra de dado pessoal detectava a pergunta, mas cedia à base quando a similaridade era alta. No híbrido, o score normalizado é máximo sempre que os dois buscadores concordam no 1º lugar, mesmo em outro assunto. Foi uma regressão da troca da exceção para similaridade, feita na rodada anterior.
- **Correção:** a exceção agora depende de a pergunta citar um tema da base (`temas.json` → `termos`). A camada 6 ganhou a mesma trava. A lista de dado pessoal passou a cobrir salário, 13º, PLR e adiantamento.

Outras correções:
- a condução reconhece pedidos de permissão com quantidade e adjetivos ("posso te perguntar algumas coisas importantes?");
- o prompt tem 4 regras novas (contas entre valores de naturezas diferentes, lista de benefícios, palavras da base, desconto ambíguo);
- `modoLlm` só aparece no log quando a camada 7 é usada.

### 2.3.5 Correções do segundo teste manual

Segundo teste manual com o perfil Bruno (26/10/2026):
- **Perguntas compostas:** pergunta que cita 2 ou mais temas ou pede conta ("somado", "soma", "total", "junto", "mais", "diferença") não recebe resposta pronta e vai para a camada 7 (`ehPerguntaComposta`). Termos genéricos ("operadora", "cartão", "benefício", "seguradora") não contam como segundo tema: "qual a operadora do vale?" continua com resposta pronta. Na camada 7, o melhor item de cada tema citado vai na frente dos trechos.
- **Sem informação × não entendi:**
  - "Não entendi" ficou só para mensagens sem sentido identificável ("hmm", letras soltas).
  - Pergunta clara, ou que cita um assunto de Pessoas reconhecido (`ASSUNTOS_PESSOAS` em `listas-seguranca.ts`: bônus, PLR, feriado, escala, jornada, ponto, hora extra, férias, vale transporte, odontológico, seguro de vida, day off, assiduidade, ATS, admissão, demissão, treinamento, uniforme...), recebe "ainda não tenho essa informação", vira lacuna e conta para o transbordo.
  - Assunto reconhecido sem tema da base (o termo do assunto sai antes: "vale transporte" não conta como o tema do vale) vai direto para a camada 8, sem resposta pronta e sem chamar o gerador.
- **Dado pessoal:** a lista ganhou horário, local de trabalho, escala e gestor da pessoa. A PLR passou a ser dado pessoal só quando é da própria pessoa ("minha PLR"). "Como funciona a PLR?" vira lacuna.
- **Lista de benefícios:** "quais benefícios eu tenho?" e variações são resolvidas na camada 7 sem busca. Vai um trecho por tema liberado para o perfil, o de público mais específico (ex.: o plano do nível da pessoa). O roteirizado cita cada tema com a primeira frase da resposta aprovada e lembra que a lista completa é confirmada com o DP.
- **Aberturas da camada 6:** saiu "Boa pergunta, <nome>.".
- **Log:** quando a camada 7 chama o gerador e a resposta é descartada (camada 8), o log registra `modoLlm` e os tokens (`llmUsada` na saída do `/api/chat`). O custo já entrava no gasto do dia.

Quarto teste manual:

- **Trechos por margem:** a camada 7 deixava de fora itens quase empatados com o 3º (corte fixo nos 3 primeiros). Agora vão os 3 primeiros relevantes e os seguintes a até `MARGEM_TRECHOS` (0,05) do 1º, até `MAX_TRECHOS` (5). Variações novas em va-desconto-ausencia e va-admissao-valor ("trabalhar só 15 dias", "metade do mês", "menos dias").
- **Custo explicado:** `llm.chamadas` detalha reescrita, resumo e resposta; o custo numa resposta da camada 6 vinha do resumo da memória.
- **Oferta de atendente:** só na camada 8 e com confiança abaixo de 0,7 na camada 7; o prompt proíbe o Claude de oferecer.
- **Dúvidas pendentes:** até 3, a mais recente respondida e as outras lembradas.

### 2.4 Identificação e sessão

- O perfil é escolhido no simulador (equivale ao número de telefone no WhatsApp).
- Formatos aceitos para a confirmação: `12/03/1990, 123`, `12/03/1990 123`, `12-03-1990 123` e `12031990 123`.
- A sessão expira após 2 horas sem uso e guarda até 10 trocas. Mensagens de identificação entram no histórico como "(dados de identificação omitidos)".
- `POST /api/chat/reiniciar` e o comando "sair" apagam a sessão.
- O bloqueio e o limite por minuto valem por perfil (no produto, por telefone): abrir sessão nova ou reiniciar a conversa não zera as tentativas nem o bloqueio. Depois de `BLOQUEIO_MINUTOS`, as tentativas zeram. Na demonstração, `POST /api/chat/desbloquear` libera o perfil; no produto, quem libera é o RH.

### 2.5 Transbordo

O transbordo para o atendente acontece em quatro situações: pedido explícito (camada 4), item sensível (camada 6), duas lacunas seguidas (camada 8) e decisão do colaborador ao receber a oferta. Condução, ciência, fora de escopo e dado pessoal não contam para as duas lacunas seguidas nem zeram a contagem; uma resposta das camadas 6 ou 7 zera. Na demonstração, o atendente é simulado pela rota `POST /api/chat/atendente`.

### 2.6 Mensagens

Todos os textos fixos estão em `src/esteira/mensagens.ts`, com tom provisório até o documento de tom de voz do RH. O horário informado no transbordo é "de segunda a sexta, das 8h às 18h". A resposta de dado pessoal orienta a consultar o holerite no portal do RM ou falar com o Departamento Pessoal.

### 2.7 Custos

| Item | Valor de referência |
| --- | --- |
| Mensagem do WhatsApp (front-end) | R$ 0,035 por mensagem acima das 1.000 grátis |
| Resposta com Claude Haiku 5.5 | Cerca de US$ 0,0006 |
| Orçamento diário do Claude | US$ 0,50 (cerca de 800 respostas por dia) |
| Camadas 1 a 6 e 8 | Sem custo de IA |

A API calcula o custo real de cada chamada pelo `usage` da Anthropic e o devolve em `custo.llmUsd`. Ao atingir o orçamento diário, a camada 7 usa o roteirizado até a meia-noite de Brasília. Há ainda timeout de 15 s e limite de 20 chamadas por minuto, com o roteirizado como alternativa (*fallback*).

### 2.8 Rotas da API

| Método | Rota | Resumo |
| --- | --- | --- |
| GET | `/api/health` | Situação, modo da LLM, modelo, gasto do dia e orçamento |
| GET | `/api/perfis` | Perfis sem dados de confirmação |
| GET | `/api/base` | Itens (sem `observacao`) e temas; `?perfilId=` filtra pelo perfil |
| GET | `/api/temas` | 9 temas em ordem, com situação |
| POST | `/api/chat` | Processa a mensagem na esteira |
| POST | `/api/chat/reiniciar` | Apaga uma sessão |
| POST | `/api/chat/desbloquear` | Libera um perfil bloqueado (só na demonstração) |
| POST | `/api/chat/atendente` | Simula o atendente (responder ou encerrar) |
| GET | `/api/alertas` | Alertas de identificação, conduta e burla, mais recentes primeiro |
| GET | `/api/lacunas` | Perguntas sem resposta, mais recentes primeiro |

Erros voltam como `{ "erro": "..." }` em português: 400 (entrada inválida), 404 (rota, perfil ou sessão inexistente), 409 (sessão fora do atendimento) e 413 (corpo acima de 10 KB).

## 3. Achados da revisão estática

Situação atualizada no commit "Bloqueio por perfil e correções da revisão de QA".

| ID | Achado | Onde | Situação |
| --- | --- | --- | --- |
| A-01 | ~~A tabela de Endpoints do README não lista `GET /api/alertas` e `GET /api/lacunas`.~~ | README, seção Endpoints | Falso positivo: a tabela já listava as duas rotas e `/api/chat/atendente`. A revisão leu só parte do arquivo. |
| A-02 | O Mapa da esteira do README não cita dado pessoal (camada 4), continuação da conversa, caso específico e restrição à base (camada 7). | README, seção Mapa da esteira | Tratado |
| A-03 | Nenhum item da base está marcado como `sensivel`; o transbordo por item sensível não pode ser exercitado com os dados atuais. | `src/data/base.json` | Tratado no teste: `test/rotas/chat-sensivel.test.ts` usa uma cópia da base em memória; `base.json` não muda |
| A-04 | O bloqueio da identificação fica na sessão. Uma mensagem sem `sessaoId` cria sessão nova com 3 novas tentativas. | `sessoes.ts`, `camada2-identificacao.ts` | Tratado: bloqueio por perfil em `controle-perfil.ts` |
| A-05 | O back-end não tem CLAUDE.md; só o front-end tem. | raiz do repositório | Tratado: `CLAUDE.md` criado |
| A-06 | O tipo do item no front-end (`src/api/client.ts`) ainda declara `observacao`, que a API não envia mais. | front-end | Aberto |
| A-07 | Mensagem vazia e acima de 500 caracteres retornam 200 com resposta da camada 1 em vez de 400. É comportamento projetado, mas precisa estar claro para quem integra. | `camada1-controle.ts` | Aceito (comportamento projetado) |

## 4. Lacunas

Perguntas que a documentação não responde. Cada uma precisa de um responsável no RH ou na TI antes de virar requisito testável.

| ID | Lacuna | Responsável sugerido |
| --- | --- | --- |
| L-01 | O proporcional do VA no mês da admissão considera dias úteis ou dias corridos? | DP |
| L-02 | Os 8% a 25% do plano de saúde são participação do colaborador ou subsídio da empresa? (itens `ps-esgo`, `ps-cen1` e `ps-nqc3` marcados "a validar") | RH, DP |
| L-03 | Estagiário tem direito ao Vale Alimentação / Refeição? (todos os itens `va-*` marcados "a validar") | RH |
| L-04 | Qual é o canal oficial para dados pessoais (holerite, saldo de férias, banco de horas)? O portal do RM é o caminho certo para todos os perfis? | DP, TI |
| L-05 | Qual é o tom de voz oficial do assistente? | Pessoas e Cultura |
| L-06 | Quais são os contatos de cada área para o transbordo e para as orientações? | Pessoas e Cultura |
| L-07 | O horário de atendimento humano é mesmo de segunda a sexta, das 8h às 18h? Há plantão ou feriados? | DP |
| L-08 | Por quanto tempo as conversas, alertas e lacunas devem ser guardados em produção (LGPD)? Até a resposta e a exclusão por prazo, as lacunas só podem ser gravadas com dados fictícios. | RH, Jurídico, TI |
| L-09 | O bloqueio passou a valer por perfil (telefone) por 30 minutos, configurável. Falta o RH confirmar a duração e quem libera no produto. | RH, Segurança da Informação |
| L-10 | Qual é o tempo de resposta aceitável para o colaborador no WhatsApp? | Pessoas e Cultura, TI |
| L-11 | Quem revisa as lacunas registradas e com que frequência a base é atualizada? | RH |
| L-12 | Qual é o critério de aceite para a qualidade das respostas geradas (precisão mínima, amostra revisada)? | RH, TI |
| L-13 | Quais assuntos são sensíveis e devem ir direto ao atendente (ex.: desligamento, assédio, saúde)? | RH, Jurídico |
| L-14 | Os alertas de conduta e burla devem ser notificados a alguém em tempo real? | RH, Segurança da Informação |
| L-15 | **Pendência antes do piloto.** Quem relata uma ofensa ("meu chefe me chamou de burro") recebe a resposta de conduta e gera um alerta contra si, porque o filtro da camada 5 procura só a palavra. Como tratar esses relatos, e para quem encaminhar? O filtro não muda até a decisão. | RH |
| L-16 | **Regra provisória em uso.** Quem é admitido antes da compra mensal (por volta do dia 15) recebe o proporcional e o primeiro valor integral quando? A base só explica quem entrou depois. O dia 15 conta como antes ou depois? Até a resposta, quem diz que entrou até o dia 15 recebe um texto fixo que encaminha ao DP (`src/pipeline/admission-rule.ts` e `messages.earlyAdmission`). | RH, DP |
| L-17 | Por quanto tempo guardar as mensagens que citam o nome de outra pessoa ("qual é o salário do João?")? E quem pode ver o alerta de insistência em dados de outras pessoas? Hoje, a mensagem segue o prazo das conversas, com o nome citado, e o alerta, que não diz quem foi procurado, aparece para todos que abrem o painel. O alerta usa o tipo `burla` até a parte 2 da etapa 7.7, que cria um tipo próprio, com rótulo neutro. | Jurídico, DP |

## 5. Riscos de produto

Probabilidade (P) e impacto (I) em Alta, Média ou Baixa.

| ID | Risco | P | I | Mitigação existente ou sugerida |
| --- | --- | --- | --- | --- |
| R-01 | Resposta errada com confiança alta (ex.: regra mal aplicada ao caso da pessoa) | Média | Alta | Restrição aos trechos da base, conferência de `itensUsados`, limiar 0,5, revisão manual por amostragem |
| R-02 | Base desatualizada ou com regra ainda não validada pelo RH (L-01 a L-03) | Alta | Alta | Campo `observacao` "a validar", textos com "regra a confirmar com o RH" |
| R-03 | Contorno do bloqueio de identificação abrindo nova sessão (A-04) | Baixa | Alta | **Tratado** no commit "Bloqueio por perfil e correções da revisão de QA": bloqueio e limite por minuto por perfil, com testes de regressão em `test/rotas/chat-bloqueio.test.ts` |
| R-04 | Telefones desatualizados no RM levam um colaborador a ser recusado ou outra pessoa a usar o número | Média | Alta | Confirmação com nascimento e CPF; processo de atualização no DP |
| R-05 | Exposição de dados pessoais (CPF, nascimento, dados de outro colaborador) | Baixa | Alta | Dados de confirmação fora das rotas e do prompt, histórico sem identificação, alertas mascarados |
| R-06 | Burla do prompt (instruções para ignorar regras) | Média | Média | Filtro da camada 5, prompt restrito, IA só com trechos liberados |
| R-07 | Indisponibilidade, lentidão ou mudança de preço da API da Anthropic | Média | Média | Timeout, limite por minuto, orçamento diário e fallback roteirizado |
| R-08 | Mudança na política da Meta para o WhatsApp Business (preço por mensagem, regras para bots de IA) | Média | Alta | Uma mensagem por resposta; acompanhar a política antes da produção |
| R-09 | Busca lexical não reconhece paráfrases e manda perguntas válidas para a camada 8 | Alta | Média | Boas `variacoes`; embeddings em produção |
| R-10 | Excesso de transbordos sobrecarrega o DP | Média | Média | Condução, fora de escopo e dado pessoal não contam para o transbordo automático |
| R-11 | Perda de sessões, alertas e lacunas ao reiniciar a API | Baixa | Baixa (demonstração) | Tratado com o banco (CT-154 e CT-159). Sem banco, aceito na demonstração |
| R-12 | Tom inadequado ou cumprimento repetido nas respostas geradas | Média | Baixa | Regras no prompt; revisão manual |
| R-13 | Pergunta de dado pessoal respondida com item de benefício (ex.: "Qual é o valor do meu salário?" recebendo o valor do vale). Ocorreu no teste manual de 22/10/2026 com o híbrido | Baixa | Alta | **Tratado** no commit "Correções do teste manual: dado pessoal antes da camada 6 e regras do prompt": regra explícita de dado pessoal antes das camadas 6 e 7, sem exceção por similaridade, e trava de tema na camada 6 |
