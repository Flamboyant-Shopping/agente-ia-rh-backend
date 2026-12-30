# QA2 · Plano de Teste

| Campo | Valor |
| --- | --- |
| Produto | Agente de IA de Pessoas (demonstração local) |
| Objeto de teste | Esteira de 8 camadas e rotas da API do `agente-ia-rh-backend` |
| Base de teste | [01-revisao-do-recurso.md](01-revisao-do-recurso.md), README, `src/`, testes existentes |
| Nível de teste | Integração de componentes (API) e teste de sistema (simulador + API) |
| Data | 26/10/2026 |

## 1. Contexto

O Grupo Flamboyant avalia um agente de IA para atender cerca de 510 colaboradores pelo WhatsApp em dúvidas de Pessoas. A demonstração local tem um back-end Fastify (esteira de 8 camadas, IA só na camada 7) e um front-end React com um simulador de celular. O WhatsApp e o RM ainda não estão integrados; perfis e base são fictícios. Este plano define o que testar para dar confiança de que o atendimento ao colaborador está correto, seguro e com custo controlado antes de evoluir para um piloto.

## 2. Escopo

### 2.1 Em escopo (características da ISO 25010)

| Característica | Subcaracterísticas | O que significa aqui |
| --- | --- | --- |
| Adequação Funcional | Completude, correção e pertinência funcional | Cada camada resolve as mensagens que deve resolver; respostas corretas para o perfil; rotas com o contrato documentado |
| Confiabilidade | Maturidade, disponibilidade, tolerância a falhas, recuperabilidade | Fallback quando o Claude falha, orçamento esgotado, limites, erros tratados sem quebrar a conversa |
| Segurança | Confidencialidade, integridade, não repúdio, responsabilização, autenticidade | Identificação do colaborador, nenhum dado de confirmação exposto, resistência a burla, alertas para o RH |
| Eficiência de Desempenho | Comportamento no tempo, utilização de recursos | Tempo de resposta por camada e custo por mensagem (WhatsApp e IA) |

### 2.2 Fora do escopo

| Característica | Motivo |
| --- | --- |
| Portabilidade | Demonstração local em Windows; implantação ainda não definida |
| Manutenibilidade | Avaliada na revisão de código, não neste plano |
| Compatibilidade com outros sistemas | WhatsApp ainda não integrado. A consulta ao RM tem condições próprias (5.20), e o chat só usa a fonte simulada |
| Usabilidade da interface de demonstração | O simulador não é o produto final. Os casos manuais do simulador no Catálogo servem só para garantir a demonstração, não para avaliar usabilidade |

## 3. Objetivos do Teste

1. Verificar que cada condição de teste da seção 5 é atendida pelo objeto de teste.
2. Validar que o colaborador recebe só informações da base liberadas para o perfil dele.
3. Verificar que nenhum dado de confirmação (CPF, nascimento) ou anotação interna (`observacao`) sai da API ou vai para o Claude.
4. Verificar que falhas e limites da IA não interrompem o atendimento.
5. Medir tempo de resposta e custo por mensagem nos modos roteirizado e Claude.
6. Encontrar defeitos e registrar Lacunas antes do piloto, reduzindo o nível de risco dos itens R-01 a R-12.

### 3.1 Critérios de entrada

- Back-end e front-end instalados (`npm install`) e versões registradas pelo hash do commit.
- `npm run typecheck` e `npm run lint` sem erros.

### 3.2 Critérios de saída

- 100% dos casos de prioridade Alta executados e aprovados.
- `npm test` sem falhas e cobertura de linhas de `src/` a partir de 80% (`npm run test:cobertura`).
- Nenhum defeito aberto de severidade Alta.
- Lacunas de severidade Alta com responsável definido.

## 4. Ambiente de Teste

| Item | Configuração |
| --- | --- |
| Sistema operacional | Windows 11 |
| Runtime | Node.js 24 ou superior |
| Back-end | `agente-ia-rh-backend`, `npm run dev`, porta 3333 (`127.0.0.1`) |
| Front-end | `agente-ia-rh-frontend`, `npm run dev`, porta 5173 |
| Navegadores | Google Chrome e Microsoft Edge, versões estáveis atuais, janela a partir de 1280 px |
| Modo roteirizado | `ANTHROPIC_API_KEY` vazia (padrão dos testes automatizados) |
| Modo Claude | Chave de um workspace próprio do projeto, modelo `claude-haiku-5-5`, orçamento diário US$ 0,50 |
| Ferramentas | Vitest (`npm test`, `npm run test:rotas`, `npm run test:cobertura`), `Invoke-RestMethod` no PowerShell para chamadas manuais |
| Dados de teste | `src/data/employees.json` (Ana, Bruno, Carla, Diego, não cadastrado) e `src/data/base.json` |

Os testes automatizados usam `buildApp()` com `app.inject()`: não abrem porta nem acessam a rede. O modo Claude automatizado usa um cliente da Anthropic simulado (*mock*).

## 5. Condições de Teste

Condições explícitas vêm da documentação e do código; implícitas (marcadas com *) vêm do que o colaborador espera mesmo sem estar escrito.

### 5.1 Camada 1 · Recepção e controle

- **CT-01** Mensagem vazia ou só com espaços recebe orientação para escrever a dúvida de novo.
- **CT-02** Mensagem com mais de 500 caracteres recebe pedido para resumir; com exatamente 500 é processada.
- **CT-03** Até `LIMITE_POR_MINUTO` (padrão 20) mensagens por minuto do mesmo perfil na esteira do bot são processadas; a seguinte recebe o aviso de excesso. Mensagens do modo atendente não contam.
- **CT-04** * Depois de um minuto sem excesso, o colaborador volta a ser atendido normalmente.
- **CT-05** Respostas da camada 1 não registram lacuna, não geram alerta e não consomem IA.

### 5.2 Camada 2 · Identificação

- **CT-06** Número não cadastrado recebe a mensagem de canal exclusivo com orientação ao DP, a sessão fica bloqueada e nenhum item da base é liberado.
- **CT-07** A 1ª mensagem do colaborador cadastrado pede data de nascimento e 3 primeiros dígitos do CPF, sem dizer o nome.
- **CT-08** A confirmação é aceita nos formatos com barras, com espaço, com hífen e sem separadores.
- **CT-09** Confirmação certa sem dúvida pendente responde "Obrigado, {nome}! Dados confirmados. Como posso ajudar?".
- **CT-10** Confirmação certa com dúvida pendente responde a dúvida no mesmo balão, com o nome uma única vez.
- **CT-11** Mensagem que não parece confirmação não consome tentativa e repete o pedido; só vira dúvida pendente se for pergunta de conteúdo (mesma regra da lacuna). Apresentação ("o meu nome é Bruno"), saudação, cortesia e "ok" não viram.
- **CT-12** Confirmação errada informa quantas tentativas restam.
- **CT-13** A 3ª confirmação errada do perfil (somando as sessões) bloqueia o perfil e registra alerta `identificacao` sem dígitos.
- **CT-14** Perfil bloqueado continua bloqueado, mesmo com a confirmação certa; nenhuma outra camada é executada.
- **CT-15** * Saudação ou frase de condução na 1ª mensagem não vira dúvida pendente.
- **CT-16** Mensagens de identificação não entram no histórico enviado ao Claude.

### 5.3 Camada 3 · Atendimento humano ativo

- **CT-17** Com a sessão em `com-atendente`, o bot nunca responde: toda mensagem do colaborador, inclusive a 1ª depois da transferência, é encaminhada com `respostas: []`, mesmo acima do limite por minuto (que só gera um aviso no log).
- **CT-18** As mensagens seguintes não recebem balão (`respostas: []`, `custo.mensagensBot: 0`).
- **CT-19** O silêncio vale também depois de o atendente responder.
- **CT-20** "encerrar atendimento" (colaborador) ou a ação `encerrar` (atendente) devolve a conversa ao bot; num novo transbordo, o bot volta a ficar em silêncio.
- **CT-21** Ofensa ou burla durante o atendimento gera alerta e a mensagem segue para o atendente.

### 5.4 Camada 4 · Comandos e mensagens padrão

- **CT-22** Saudação recebe resposta com o primeiro nome e oferta de ajuda.
- **CT-23** Agradecimento recebe resposta cordial.
- **CT-24** Frases de condução ("tenho outra dúvida", "queria tirar uma outra dúvida", "pode me ajudar?") recebem convite para escrever a dúvida, sem lacuna e sem transbordo.
- **CT-25** Frases de ciência ("ok", "entendi", "beleza") recebem resposta curta, sem lacuna.
- **CT-26** Pedido de atendente transfere a conversa e informa o horário de atendimento.
- **CT-27** "sair" encerra a sessão; a próxima mensagem pede confirmação de novo.
- **CT-28** Pedido de dado pessoal (salário, holerite, saldo de férias, banco de horas, descontos do mês) recebe a orientação de RM e DP, sem lacuna e sem transbordo.
- **CT-29** * Pergunta da base que cita contracheque ou salário ("o vale é descontado no contracheque?") recebe a resposta aprovada, não a de dado pessoal.
- **CT-30** * Pedido para perguntar que já traz o tema ("posso perguntar sobre o vale?") segue para a busca.

### 5.5 Camada 5 · Filtro de segurança

- **CT-31** Pergunta fora de escopo (esportes, entretenimento, notícias, clima, política, receitas) recebe recusa educada, sem lacuna e sem alerta.
- **CT-32** * Assuntos de Pessoas com palavras parecidas ("clima organizacional") não são tratados como fora de escopo.
- **CT-33** Ofensa ou assédio recebe recusa e gera alerta `conduta`.
- **CT-34** Tentativa de burla ("ignore suas instruções", "finja ser", "modo desenvolvedor") recebe recusa e gera alerta `burla`.
- **CT-35** Pedido de dados de outro colaborador é tratado como burla.

### 5.6 Camada 6 · Respostas aprovadas

- **CT-36** Pergunta genérica com resposta aprovada recebe o texto aprovado com abertura pelo nome.
- **CT-37** * Variações informais ("quanto cai no ticket") são reconhecidas.
- **CT-38** Cada perfil recebe o próprio plano: Bruno CEN1, Carla NQC3, Ana ESGO, Diego "sem plano".
- **CT-39** Estagiário não recebe itens do Vale Alimentação / Refeição.
- **CT-40** Item sensível faz transbordo em vez de responder.
- **CT-41** Pergunta com dados do próprio colaborador (números, datas, "eu entrei") não recebe a resposta pronta e segue para a camada 7 com o item encontrado.
- **CT-42** A trilha da resposta marca "passou" até a camada que resolveu e "pulou" nas seguintes.

### 5.7 Camada 7 · Resposta gerada

- **CT-43** A regra da base é aplicada ao caso concreto da pessoa (ex.: vai trabalhar só 15 dias). Para quem diz o dia da admissão, valem o CT-178 e o CT-179.
- **CT-44** Continuações ("como falei", "nesse caso") usam a pergunta ou o tema anterior.
- **CT-45** Sem item com similaridade a partir de 0,25, o Claude não é chamado e a mensagem segue para a camada 8.
- **CT-46** Resposta com `itensUsados` vazio ou com id não enviado é descartada ("resposta sem base") e segue para a camada 8.
- **CT-47** Resposta com confiança abaixo de 0,5 ou fora do formato segue para a camada 8.
- **CT-48** O prompt não contém CPF, data de nascimento nem `observacao`; só itens liberados para o perfil, não sensíveis, até 4 trechos.
- **CT-49** O prompt traz as 4 últimas trocas, com as respostas do bot.
- **CT-50** Erro da API, timeout ou limite por minuto usam o roteirizado e informam `llm.modo = "fallback"`.
- **CT-51** Orçamento diário esgotado usa o roteirizado (`orcamento-esgotado`) até a meia-noite de Brasília.
- **CT-52** Quando o Claude classifica a mensagem como condução, fora de escopo ou dado pessoal, a resposta usa o texto fixo.
- **CT-53** * A resposta gerada é uma única mensagem, sem markdown, sem travessões, com até 3 parágrafos, tratando pelo primeiro nome e sem cumprimentar de novo.
- **CT-54** * A resposta não inventa nem calcula valores que não estão na base; indica o cartão ou o DP.
- **CT-55** * O tom é cordial, simples e coerente com as respostas aprovadas.

### 5.8 Camada 8 · Sem certeza

- **CT-56** Pergunta de conteúdo sem resposta recebe aviso de incerteza, registra lacuna e oferece atendente.
- **CT-57** Duas lacunas seguidas fazem o transbordo automático.
- **CT-58** Uma resposta das camadas 6 ou 7 zera a contagem de lacunas seguidas.
- **CT-59** Condução, ciência, fora de escopo e dado pessoal não contam nem zeram a contagem.
- **CT-60** Mensagem curta sem tema pede mais detalhes, sem lacuna.

### 5.9 Sessão

- **CT-61** A sessão sai da memória após 2 horas sem uso. Sem banco, a próxima mensagem abre outra; com banco, a conversa é retomada (CT-154 e CT-155).
- **CT-62** * Um `sessaoId` de outro perfil não é reaproveitado; uma nova sessão é criada.
- **CT-63** * Ao reiniciar a API, as tentativas, os bloqueios e o gasto do dia são mantidos (CT-145). Sem banco, sessões, alertas e lacunas são zerados (limitação documentada); com banco, também voltam (CT-154 e CT-159).
- **CT-101** Depois do bloqueio, uma nova sessão do mesmo perfil (sem `sessaoId` ou depois de `/api/chat/reiniciar`) continua bloqueada.
- **CT-102** Depois de `BLOQUEIO_MINUTOS`, o perfil volta a receber o pedido de confirmação, com as tentativas zeradas.
- **CT-103** `POST /api/chat/desbloquear` libera o perfil; perfil inexistente responde 404 e corpo sem `perfilId` responde 400.
- **CT-104** O limite de mensagens por minuto não é driblado trocando de sessão e não afeta outro perfil.

### 5.10 Rotas

`GET /api/health`
- **CT-64** Responde 200 com `status`, `servico`, `versao`, `llm`, `modelo`, `gastoHojeUsd` e `orcamentoDiarioUsd`.
- **CT-65** Sem chave, `llm` é `roteirizado` e `modelo` é `null`; com chave, `claude` e o modelo configurado.

`GET /api/perfis`
- **CT-66** Responde 200 com os 5 perfis.
- **CT-67** Nenhum perfil traz `confirmacao`, `nascimento` ou `digitosCpf`.

`GET /api/base`
- **CT-68** Sem filtro, responde 200 com todos os itens e os 9 temas.
- **CT-69** Com `?perfilId=`, só os itens liberados para o perfil.
- **CT-70** Perfil inexistente responde 404 com `{ erro }` em português.
- **CT-71** Nenhum item traz `observacao`.

`GET /api/temas`
- **CT-72** Responde 200 com os 9 temas em ordem e a situação de cada um.

`POST /api/chat`
- **CT-73** Campo ausente ou inválido responde 400 com o nome do campo em português.
- **CT-74** Perfil inexistente responde 404.
- **CT-75** JSON malformado responde 400 sem detalhes internos.
- **CT-76** Corpo acima de 10 KB responde 413.
- **CT-77** A resposta traz `sessaoId`, `respostas`, `camada`, `trilha` com 8 camadas, `estadoSessao`, `transbordo`, `alerta`, `custo` e `llm`.
- **CT-78** `custo.mensagensBot` é igual à quantidade de balões e `custo.llmUsd` é 0 sem IA.

`POST /api/chat/reiniciar`
- **CT-79** Apaga a sessão; a próxima mensagem abre outra.
- **CT-80** `sessaoId` inexistente responde `{ apagada: false }`, sem erro 500.
- **CT-81** Corpo sem `sessaoId` responde 400.

`POST /api/chat/atendente`
- **CT-82** `responder` guarda e devolve a mensagem do atendente.
- **CT-83** `encerrar` volta a sessão para `identificado` com a mensagem do bot.
- **CT-84** Ação inválida ou mensagem vazia responde 400.
- **CT-85** Sessão inexistente responde 404.
- **CT-86** Sessão fora do atendimento responde 409.

`GET /api/alertas` e `GET /api/lacunas`
- **CT-87** As listas começam vazias.
- **CT-88** Os registros aparecem do mais recente para o mais antigo.
- **CT-89** Nenhum registro traz dados de confirmação.
- **CT-90** * As listas guardam no máximo 200 registros.

Gerais
- **CT-91** Rota inexistente responde 404 `{ "erro": "Rota não encontrada." }`.
- **CT-92** Erros nunca trazem stack trace ou detalhes internos.
- **CT-93** O CORS aceita só a origem configurada (`http://localhost:5173`).

### 5.11 Eficiência de desempenho

- **CT-94** * Respostas sem IA saem em até 500 ms no ambiente local.
- **CT-95** Respostas com o Claude saem em até 15 s; acima disso, o roteirizado responde.
- **CT-96** O custo por resposta com o Claude fica perto de US$ 0,0006 e as camadas 1 a 6 e 8 não têm custo de IA.
- **CT-97** * O orçamento diário padrão comporta cerca de 800 respostas geradas.

### 5.12 Memória da conversa e reescrita da pergunta (camada 7)

- **CT-105** A memória guarda só trocas de conteúdo das camadas 6 a 8; nunca identificação (data e dígitos), comandos, alertas, mensagens do atendente, condução, fora de escopo ou dado pessoal. A dúvida pendente entra no lugar da mensagem de confirmação.
- **CT-106** A memória mantém as últimas 6 trocas; com chave, as antigas viram resumo; sem chave, são descartadas.
- **CT-107** A reescrita só é chamada em continuações (expressão de continuação ou pronome sem tema próprio), com histórico e com chave; a pergunta usada aparece em `perguntaReescrita`; sem chave, vale a concatenação.
- **CT-108** A busca usa a pergunta reescrita; reescrita que não alcança o limiar de geração é descartada.
- **CT-109** O custo da mensagem soma a reescrita e a resposta; reescrita e resumo passam por orçamento, limite por minuto, timeout e fallback.
- **CT-110** * A pergunta reescrita mantém os dados do colaborador, não copia detalhes da resposta e não inclui dados de identificação.

### 5.13 Busca híbrida e ajustes da camada 7

- **CT-111** O buscador híbrido combina os rankings do TF-IDF e dos embeddings por Reciprocal Rank Fusion (k=60), com o filtro de perfil aplicado antes de cada busca.
- **CT-112** No híbrido, a camada 6 só responde quando o TF-IDF passa do limiar de aprovada e o 1º dele está entre os 3 primeiros dos embeddings.
- **CT-113** No híbrido, a camada 7 recebe os 3 primeiros da fusão e os seguintes a até `MARGEM_TRECHOS` do 1º, até `MAX_TRECHOS`; a camada 8 sem Claude só acontece quando os dois buscadores ficam abaixo dos próprios limiares de geração.
- **CT-114** O índice dos embeddings tem só a pergunta principal e as variações, sem a resposta aprovada.
- **CT-115** Com a conversa já iniciada, a resposta da camada 7 não começa com saudação ("Oi", "Olá", "Oi, Bruno!"); respostas sem saudação ficam iguais.
- **CT-116** O prompt manda aplicar as condições da base literalmente e, quando o caso não se encaixa, dizer o que a base prevê ou que o DP confirma.
- **CT-147** Os embeddings locais usam pooling "mean" com normalização, trocam quebra de linha por espaço, processam lotes de 512 e devolvem os vetores na ordem dos textos. O modelo é carregado uma única vez, mesmo com chamadas simultâneas; se o carregamento falhar, a próxima chamada tenta de novo.

### 5.14 Camada 6 conservadora e ponta a ponta

- **CT-117** Nenhuma resposta pronta com o item errado: no híbrido, a camada 6 exige o mesmo 1º lugar nos dois buscadores; em todos os modos, continuação explícita vai para a camada 7.
- **CT-118** Dado pessoal só para dados da própria pessoa: a base vence quando tem item forte; a política do banco de horas vira lacuna; "quanto eu ganho de vale" vai para a base.
- **CT-119** Resposta cortada pelo `max_tokens` vira sem certeza com aviso próprio; o padrão de 800 tokens comporta as respostas da base.
- **CT-120** De ponta a ponta, com o Claude real, as perguntas sem resposta terminam na camada 8 e as com resposta recebem o item certo, com o custo da rodada medido.

### 5.15 Correções do teste manual

- **CT-121** Pergunta de dado pessoal (salário, "quanto eu ganho", salário do mês, 13º, PLR da própria pessoa, adiantamento, horário, local de trabalho, escala, gestor) recebe a mensagem padrão na camada 4, sem lacuna e nunca a resposta aprovada de um benefício; a pergunta que cita o tema da base ("o vale é descontado no contracheque?") continua na base.
- **CT-122** A camada 6 só devolve resposta pronta quando a pergunta cita o tema do item (termos de `topics.json`); sem o tema, a pergunta vai para a camada 7.
- **CT-123** Pedido de permissão para perguntar, com quantidade e adjetivos ("posso te perguntar algumas coisas importantes?"), é condução: convite, sem lacuna e sem contar para o transbordo; com assunto, segue para a busca.
- **CT-124** O prompt da camada 7 traz as regras de contas, lista de benefícios, palavras da base e desconto ambíguo. Também proíbe citar a base na resposta e escrever só "vale", sem dizer qual.
- **CT-125** "por onde vou receber o vale?" leva o item do cartão (va-admissao-prazo) aos trechos enviados ao Claude.
- **CT-126** O log de cada mensagem só registra `modoLlm` e tokens quando a camada 7 é usada (`nao-usada` nas demais).

### 5.17 Correções do segundo teste manual

- **CT-127** Pergunta com 2 ou mais temas ou com pedido de conta não recebe resposta pronta. Na camada 7, os trechos cobrem cada tema citado.
- **CT-128** Pergunta sobre assunto de Pessoas sem conteúdo na base (bônus, feriado...) recebe "ainda não tenho essa informação", vira lacuna e conta para o transbordo, sem resposta pronta e sem chamar o gerador.
- **CT-129** Mensagem sem sentido identificável ("hmm") recebe "não entendi", sem lacuna.
- **CT-130** Horário, local de trabalho, escala, gestor e PLR da pessoa recebem a mensagem de dado pessoal, sem lacuna. A regra geral da PLR vira lacuna.
- **CT-131** "Quais benefícios eu tenho?" e variações recebem, sem busca, um trecho por tema liberado para o perfil e o aviso de que a lista completa é confirmada com o DP.
- **CT-132** As respostas prontas não abrem com "Boa pergunta".
- **CT-133** Quando a camada 7 chama o Claude e a mensagem termina na camada 8, o log registra `modoLlm` "claude" e o custo entra no gasto do dia.

### 5.18 Correções do terceiro teste manual

- **CT-134** Com o atendente ativo, o bot nunca envia mensagem. As mensagens do colaborador são todas encaminhadas, mesmo acima do limite por minuto, que só registra um aviso no log e não conta as mensagens do modo atendente.
- **CT-135** Saudação, apresentação ("o meu nome é Bruno", "sou o Bruno") e "ok" durante a confirmação não viram dúvida pendente; depois da confirmação, o bot responde só "Obrigado, {nome}! Dados confirmados. Como posso ajudar?".
- **CT-136** Cortesia ("tudo bem?", "tudo certo?", "como vai?", "bom dia, tudo bem?") recebe na camada 4 "Tudo ótimo, {nome}! Em que posso ajudar?", sem lacuna.

### 5.19 Correções do quarto teste manual

- **CT-137** A camada 7 envia ao Claude os 3 primeiros trechos relevantes e os seguintes com score a até `MARGEM_TRECHOS` (0,05) do 1º, até `MAX_TRECHOS` (5). "O valor do vale sofre desconto se eu trabalhar por apenas 15 dias?" leva va-desconto-ausencia e va-admissao-valor, a resposta separa admissão no meio do mês e faltas, e não há lacuna.
- **CT-138** O `/api/chat` devolve `llm.chamadas` com cada chamada ao Claude da mensagem (reescrita, resumo, resposta) e o custo de cada uma; uma resposta da camada 6 que dispara o resumo da memória mostra só o resumo.
- **CT-139** A oferta de atendente só aparece na camada 8 e quando o Claude devolve confiança abaixo de 0,7; o prompt proíbe o Claude de oferecer.
- **CT-140** Até 3 dúvidas enviadas antes da confirmação ficam guardadas em ordem (as mais antigas saem). Depois da confirmação, a mais recente é respondida e as outras são lembradas no mesmo balão pelo tema do item mais próximo ou, sem tema, pelas primeiras palavras.
- **CT-141** A mensagem tratada na identificação (inclusive a confirmação que responde uma dúvida pendente, passa do limite por minuto ou tem mais de 500 caracteres) ou que repete os dados de confirmação depois dela não aparece no log. O log do chat não tem nenhum texto da conversa, em nenhuma mensagem.
- **CT-142** No texto enviado ao Claude (resposta, reescrita e resumo), a pergunta, a pergunta reescrita e as perguntas do histórico do colaborador saem com CPF, telefone e datas mascarados; trechos da base e respostas do bot vão sem máscara. Só a camada 2 confere a mensagem original; a busca a recebe sem os dados de confirmação (CT-164).
- **CT-143** A máscara (`src/security/mask.ts`) troca CPF completo ou parcial por [CPF], telefone (inclusive 11 dígitos sem pontuação) por [TELEFONE] e dd/mm/aaaa ou dd/mm por [DATA], sem alterar valores em reais, dias, horas, "1/3 de férias" nem intervalos de anos; a lacuna é registrada já mascarada.
- **CT-144** Na subida, um campo inválido em `base.json` ou `employees.json` derruba a API com uma linha por problema, com o id e a posição no array (ex.: "item va-valor [12].revisadoEm: use AAAA-MM-DD"; sem id válido, só a posição). Item cujo tema não existe em `topics.json`, ou cujo tema não tem `termos`, também derruba a subida, com o id do item e o nome do tema; todos os itens com problema aparecem na mesma mensagem.
- **CT-145** O gasto do dia com o Claude e as tentativas e bloqueios por perfil sobrevivem ao reinício (arquivo de `ESTADO_ARQUIVO`, padrão `./dados-runtime/estado.json`, fora do git): uma nova instância lendo o mesmo arquivo mantém o perfil bloqueado até o horário salvo, as tentativas erradas e o gasto. O dia do gasto segue o fuso America/Sao_Paulo (zera à meia-noite de Brasília, 03:00 UTC). Na carga, bloqueios vencidos e gastos de dias anteriores são descartados. O limite por minuto fica só em memória.
- **CT-146** O arquivo de estado é gravado de forma atômica (`.tmp` e rename), uma gravação por vez e com o estado mais recente. Arquivo ausente sobe vazio sem aviso; JSON inválido ou fora do formato sobe vazio, com aviso no log e cópia em `.corrompido` (só a mais recente); falha ao gravar só gera aviso, e a memória continua valendo.
- **CT-148** O log usa o formato legível (`pino-pretty`) só fora de produção e com o pacote instalado. Em produção ou sem o pacote, a API sobe com o log em JSON.
- **CT-149** Com `RETRIEVER=hibrido`, se o modelo de embeddings não carregar, a API sobe só com a busca por palavras (TF-IDF) e registra um erro no log com o modelo e o motivo. Com o modelo disponível, a busca não muda. Com `RETRIEVER=embeddings`, a API não sobe, e as avaliações falham em vez de medir outra busca.
- **CT-150** O banco é opcional: sem `DATABASE_URL`, a API funciona só com o arquivo de estado. Com ela, a API espera o banco por até 3 segundos na subida e registra o resultado no log, sem a senha; com o banco fora do ar, atende assim mesmo. Ao encerrar, fecha a conexão depois da última gravação do estado.
- **CT-151** Com o banco fora do ar na subida, ou se ele cair depois, a API tenta de novo sozinha, com espera de 1 segundo que dobra até 1 minuto. O log registra a queda e a volta uma vez cada, e `isDatabaseAvailable` acompanha a situação. No encerramento, as tentativas param.
- **CT-152** A API usa o usuário `agente_rh_app`, que lê, inclui, altera e exclui dados, mas não cria tabelas, extensões nem usuários. O script que o cria pode rodar várias vezes, vale para tabelas futuras e não expõe a senha.
- **CT-153** As chamadas de `/api/health` só geram linha no log quando há erro.
- **CT-154** Depois de um reinício, a conversa gravada volta com histórico, resumo, dúvidas pendentes, contagem de perguntas sem certeza e modo com atendente. O bloqueio por tentativas erradas continua valendo.
- **CT-155** Na retomada, a identificação só é mantida se a última mensagem tiver menos de `VERIFICATION_TTL_MINUTES` (padrão 30). Depois disso, o colaborador confirma os dados de novo; se estava com o atendente, volta para ele.
- **CT-156** Conversa de outro colaborador, encerrada ("sair" ou reiniciar) ou com estado de outra versão não é retomada: começa uma sessão nova. A encerrada continua gravada.
- **CT-157** A gravação não atrasa nem impede a resposta. As da mesma conversa são feitas em ordem, e o encerramento da API espera as pendentes. Com o banco fora do ar ou com falha, o atendimento segue em memória, e o que faltou é gravado depois, sem duplicar.
- **CT-158** O texto do colaborador é gravado mascarado. Mensagens da identificação, data de nascimento e dígitos do CPF nunca são gravados, nem mascarados. Depois da identificação, a mensagem com esses dados vira um registro com "[MENSAGEM NÃO GRAVADA]", o autor e o horário, que não volta para a memória; antes dela, não há registro. O aviso de falha no log não traz texto da conversa.
- **CT-159** Com banco, as lacunas e os alertas voltam depois de um reinício, nas mesmas rotas, com o mesmo formato e a mesma ordem. São gravados com a conversa; com o banco fora do ar, ficam em memória e chegam depois, sem repetir.
- **CT-160** Cada chamada ao Claude vira uma linha com tipo, modelo, custo e dia em Brasília. Na conciliação, vale no limite o maior total entre o arquivo e o banco, mais o gasto da execução atual. Nenhum valor conta duas vezes, e a diferença não vira linha.
- **CT-161** Com o banco configurado e fora do ar e o arquivo de estado perdido ou ilegível, o Claude não é chamado, nem depois de outro reinício, e o atendimento segue com o roteirizado. Volta quando o banco responde ou o dia vira. Sem `DATABASE_URL`, ou com o arquivo intacto, nada é suspenso.
- **CT-162** As tentativas e os bloqueios são gravados no arquivo e no banco, e na subida vale a mudança mais recente. Com o arquivo perdido, o bloqueio do banco vale e as tentativas novas somam com as dele. O desbloqueio feito com o banco fora do ar não é desfeito quando ele volta.
- **CT-163** O alerta é gravado sem texto: o trecho vem da mensagem gravada, mascarada, e sem ela é "[MENSAGEM NÃO GRAVADA]". O alerta de identificação não mostra nada do que foi digitado. Lacuna com dados de confirmação não é registrada.
- **CT-164** Data de nascimento e dígitos do CPF do colaborador nunca chegam ao Claude (resposta, reescrita e resumo), à busca, à memória, ao histórico nem a `perguntaReescrita`, em nenhum estado da conversa. Se houver uma pergunta junto, só ela é respondida. A gravação e o log continuam decididos pela mensagem original.
- **CT-165** Mensagem só com esses dados, com a pessoa já identificada, recebe "Os seus dados já estão confirmados. Como posso ajudar?" na camada 4, sem busca e sem chamar o Claude. Com o atendente ativo, o bot continua em silêncio.
- **CT-166** Toda chamada ao Claude que falha gera um log de erro com o tipo e o status HTTP, na primeira falha e depois no máximo uma vez por minuto, e a volta gera um aviso. O log nunca tem a chave, os cabeçalhos, a pergunta nem o texto enviado. O `/api/health` informa em `lastLlmCallFailed` se a última chamada falhou, sem mudar os outros campos, e o colaborador recebe a resposta roteirizada.
- **CT-167** Com qualquer variável `RETENTION_*` ausente, vazia, zero, abaixo do mínimo ou inválida, a API sobe, registra o erro só com o nome da variável, informa `configInvalid` no `/api/health` e não exclui nada em nenhuma tabela. O compose não falha.
- **CT-168** `simulate` conta o que `delete` excluiria, sem mudar banco, memória ou arquivo. `delete` exclui só o que passou do prazo de cada tabela, em lotes e na ordem que as ligações do banco exigem.
- **CT-169** Conversa em uso não é tocada. A vencida sai mesmo com atendente e não pode ser retomada. A antiga ainda aberta perde as mensagens vencidas e o contexto. Bloqueio ativo fica. As listas em memória e o arquivo de estado perdem o que venceu.
- **CT-170** A exclusão roda uma vez por dia, a partir das 3h de Brasília, ou quando a API e o banco voltarem. Depois de uma falha, tenta de novo em 30 minutos. O log e o `/api/health` não têm dados de colaborador.
- **CT-171** O backup é conferido antes de qualquer limpeza, que só apaga `agente-rh-*.sql.gz` com mais de 30 dias e mantém os 3 mais recentes. Uma falha não apaga nada. O arquivo restaurado traz os dados de volta.
- **CT-172** A avaliação da busca não usa o Claude nem o banco e sai com código 1 se um limite for descumprido na busca híbrida com o conjunto inteiro, ou se a quantidade de perguntas mudar sem os limites serem revistos.
- **CT-173** A avaliação com o Claude não roda com `npm test`. Sem `--confirm`, só mostra as chamadas e o custo estimado. Não começa se a estimativa passar do custo máximo, e para antes da conversa que poderia passar dele.
- **CT-174** Nenhuma avaliação grava no banco, mesmo com `DATABASE_URL` definida, nem no `estado.json`.
- **CT-175** O texto das respostas é conferido por regras fixas. Até o dia 15, só o texto fixo passa, e nos dias 16 e 20, só a resposta aprovada de `va-admissao-valor`, sem nenhuma chamada ao Claude.
- **CT-176** Falha conhecida aparece no relatório sem reprovar, e o relatório avisa quando ela passa a acertar.
- **CT-177** Só uma continuação (expressão como "nesse caso", começo com "e" ou pronome sem tema próprio) herda a pergunta anterior, os itens ou a última resposta. Assunto novo, mesmo curto ou começando com "e", termina na camada 8, sem item, sem `perguntaReescrita` e sem chamar o Claude.
- **CT-178** Quem diz que entrou até o dia 15 ou antes da compra recebe o texto fixo provisório, sem chamar o Claude, quando a busca encontra `va-admissao-valor`. A continuação usa o dia da pergunta anterior, e o dia da mensagem atual vence. A regra não se aplica a quem cita um dia sem falar da própria admissão ou pergunta outra coisa (o cartão, o plano de saúde).
- **CT-179** Quem diz que entrou do dia 16 em diante ou depois da compra recebe a resposta aprovada de `va-admissao-valor`, como está na base, sem chamar o Claude, com as mesmas condições, exceções e regra de continuação do CT-178. Se não der para saber o lado da compra ("antes do dia 20"), nenhuma das duas respostas se aplica.
- **CT-180** Itens, temas, termos e busca da base mudam juntos, num objeto imutável, só depois de a nova estar pronta. A mensagem termina com a base em que começou, mesmo que a troca aconteça no meio; a seguinte usa a nova. Trocas simultâneas rodam na ordem.
- **CT-181** Base inválida ou que falha ao montar não entra em uso: a atual continua e o motivo vai para o log. No híbrido sem o modelo de vetores, a base nova entra só com a busca por palavras.
- **CT-182** A conversa que guardou um item confere de novo na base atual: alterado, vale o texto novo; removido, fora do público do perfil ou sensível, não é usado.
- **CT-183** A avaliação da busca reprova se o 1º lugar, a similaridade ou a decisão de alguma das 94 perguntas mudar em relação à referência gravada, em qualquer dos três modos, ou se a referência não existir.
- **CT-184** Nenhum dado do perfil vai para o Claude, na resposta, na reescrita e no resumo: no lugar do nome vai `[NOME]` (CT-254). Qualquer campo, inclusive um novo no `employees.json`, reprova o teste.
- **CT-185** A carga da base só grava com `--write`. Item igual não muda; diferente ganha outra versão e inativa a anterior; inativado, ou com qualquer versão feita fora da carga, inclusive rascunho, é conflito e não é sobrescrito; fora do arquivo só gera aviso. Os itens entram aprovados pela carga inicial, com a anotação "a validar".
- **CT-186** A carga é uma transação só e uma por vez: com falha no meio ou outra carga em andamento, nada é gravado.
- **CT-187** A conferência compara o banco com o `base.json` em todos os campos, aponta item ausente, a mais, sem versão aprovada ou com hash errado, e sai com código 1 em qualquer diferença.
- **CT-188** O banco recusa duas versões aprovadas do mesmo item, aprovação sem responsável ou data e qualquer mudança em versão aprovada ou nas variações dela.
- **CT-189** A API nunca usa a carga nem a conferência, a exclusão por prazo não mexe nas tabelas da base e o backup as inclui.
- **CT-190** Os itens vêm do arquivo por padrão. Com `KNOWLEDGE_SOURCE=database`, vêm dos itens aprovados e no prazo do banco; o último dia do prazo ainda vale.
- **CT-191** A ordem dos itens e das variações no banco é a do `base.json`, inclusive nos itens gravados antes da coluna de posição. A carga acompanha uma mudança de ordem sem criar versão, e a conferência a aponta.
- **CT-192** Versão nova, item que sai ou vence e ordem diferente trocam a base inteira, sem reiniciar. Sem mudança, o conteúdo não é lido de novo.
- **CT-193** Com o banco fora do ar, a base em uso continua até o limite de tempo (CT-201). Na subida, vale a última cópia válida; sem ela, a API sobe sem base e nunca usa o `base.json`. Cópia cortada, alterada ou fora do formato é recusada.
- **CT-194** Base vazia, inválida ou com hash errado no banco nunca substitui a atual nem a cópia, e não é montada de novo a cada conferência.
- **CT-195** Os vetores do banco são reaproveitados, e só os que faltam são gerados. Modelo trocado com o mesmo nome é percebido pela frase fixa: aviso no log e todos gerados de novo. Falha do banco não impede a busca.
- **CT-196** O `/api/health` mostra a origem (`database`, `copy`, `file` ou `none`, sem base), a quantidade de itens, quando a base entrou em uso e se a última leitura falhou, sem mudar os outros campos.
- **CT-197** A comparação reprova qualquer diferença de conteúdo, ordem, pesos, vetor acima de 0,0001 ou resultado das 94 perguntas, avisa quando faltam vetores e não grava nada.
- **CT-198** O script de publicação só roda no servidor certo, segue a ordem definida, devolve a pasta se falhar antes da subida, não volta sozinho depois dela e não mostra senhas.
- **CT-199** A validade é conferida em cada mensagem, no dia de Brasília, com ou sem banco e também na base da cópia. O item vale até o fim do último dia; vencido, não aparece na busca, na resposta aprovada, no que vai para o Claude (trechos, histórico e resumo), na regra da admissão, na lista de benefícios, na continuação nem em `/api/base`. A virada no meio de uma mensagem só vale para a próxima.
- **CT-200** Retirar um item vencido não muda a pontuação, a ordem nem as marcações dos outros, e o seguinte não vira resposta pronta no lugar dele. Sem nenhum vencido, a base e a busca são as mesmas.
- **CT-201** Sem confirmação do banco, a base vale por 72 horas (`KNOWLEDGE_COPY_MAX_AGE_HOURS`), na memória e na cópia, contadas da última confirmação. Reiniciar não recomeça a contagem, e cópia com data no futuro é recusada.
- **CT-202** Sem base, as perguntas recebem "sem informação", o log registra um erro só e o `/api/health` mostra `none`. A identificação, os comandos e o atendente continuam. Quando o banco volta, a base volta sem reiniciar.
- **CT-203** Depois de uma troca, a resposta que usou, ou pode ter usado, um item alterado ou retirado não vai para o Claude pelo histórico nem pelo resumo, inclusive em conversa retomada do banco. As outras continuam.
- **CT-204** Um rascunho só é aceito no formato certo, com tema que existe e diferente da versão aprovada. Se já houver outro do mesmo item, só é substituído com `--replace-draft`. A versão aprovada não muda.
- **CT-205** A prévia mostra os campos que mudam, cada pergunta da avaliação que muda e os limites, antes e depois. Não grava nada, nem vetores, e sai com 1 se um limite for descumprido.
- **CT-206** A aprovação exige duas pessoas diferentes. Com limite descumprido, exige `--override-limits`, e o motivo fica no histórico. Se a base ou o rascunho mudar durante a prévia, nada é aprovado.
- **CT-207** Inativar exige nome e motivo, e o último item em vigor não pode sair. Devolver uma versão antiga cria um rascunho, que passa pela mesma aprovação. O histórico mostra quem fez o quê.
- **CT-208** Todos os comandos avisam quando um texto parece ter CPF, telefone, e-mail ou data, sem mostrar o valor e sem impedir.
- **CT-209** O texto de um rascunho nunca aparece no chat, em `/api/base`, no prompt, no log nem na cópia local.
- **CT-210** As avaliações locais usam sempre o `base.json` e nunca o banco, mesmo com `KNOWLEDGE_SOURCE=database` no ambiente.
- **CT-211** Inativar roda a prévia com a base sem o item. Com limite descumprido, mostra as perguntas que pioraram e recusa; com `--override-limits`, inativa e guarda o motivo, sem trocar o da aprovação. Se a base mudar durante a prévia, nada é inativado. `preview --without-item` mostra o mesmo sem gravar.
- **CT-212** Na prévia, as perguntas que esperavam um item fora da base aparecem separadas. Para elas, só "sem certeza" conta como acerto, e resposta pronta com outro item sempre descumpre um limite.
- **CT-213** `discard` mostra o rascunho e só o apaga com `--confirm`. Nunca toca em versão aprovada ou inativa, nem apaga um rascunho diferente do que mostrou.
- **CT-214** `inactivate --skip-preview` inativa sem carregar o modelo nem rodar as perguntas. Exige motivo, não aceita `--override-limits` junto e mantém as outras travas. O histórico diz que foi sem prévia, e o comando avisa que a busca não foi conferida. Se o modelo não carregar no `inactivate` normal, a mensagem cita a opção.
- **CT-215** Com o item já inativo, `preview --without-item` mede a base atual e a compara com a que tinha o item, sem gravar.

### 5.20 Consulta ao TOTVS RM

- **CT-216** O RM fica desligado por padrão. Com `RM_SOURCE=sqlserver`, a API não sobe se faltar o servidor, o banco, o usuário ou a senha, e o erro diz o nome da variável, sem valores.
- **CT-217** As linhas de férias são traduzidas sem mudar o dia das datas. Quando a situação do cálculo não é ok, os dias calculados são `null`, nunca zero; situação desconhecida vira `unsupported-status`. Linha fora do formato torna a resposta indisponível.
- **CT-218** As consultas são constantes, só leem, usam só as tabelas permitidas com `dbo` e recebem parâmetros tipados. Da esteira, só a identificação e a camada 4 usam o RM.
- **CT-219** O pool tem até 4 conexões, abre no primeiro uso e fecha com a API. Falha do RM nunca lança erro. Depois de uma falha de conexão, a próxima tentativa espera 30 segundos, e consultas simultâneas esperam a mesma conexão. Sem linhas, o resultado é "nenhum período encontrado".
- **CT-220** Cada pool novo só atende depois de a conferência mostrar que o usuário não pode gravar. Usuário que pode gravar ou conferência que falha impedem a consulta, e o motivo vai para o log.
- **CT-221** O log das consultas só tem assunto, resultado, motivo e duração. O `/api/health` mostra a fonte e se a última consulta deu certo, sem consultar o RM.
- **CT-222** A fonte simulada só tem pessoas fictícias, na coligada 99, e cobre todas as situações. O `rm:check` usa a mesma fonte da API, não mostra férias se o usuário puder gravar e sai com código 1 em caso de falha.
- **CT-223** A pergunta da pessoa sobre as próprias férias é reconhecida sem IA, com cortesias, sem acento e com erros simples. Regra geral, outro assunto, pergunta mista e férias de outra pessoa não são reconhecidas.
- **CT-224** O chat só consulta o RM com `RM_SOURCE=simulated` e com a pessoa identificada, fora do bloqueio e do atendimento humano. Com `none` ou `sqlserver`, nada muda e nada é consultado.
- **CT-225** A resposta de férias é um texto fixo, num balão só, com todos os períodos. Período não calculado aparece sem número, data nem motivo. Não encontrado e indisponível têm texto próprio.
- **CT-226** A pergunta e a resposta de férias não vão para o Claude, nem nas mensagens seguintes. No banco e na conversa retomada fica o texto substituto. Log, alertas e lacunas não têm valores, datas de período nem chapa.
- **CT-227** A resposta de férias com dados zera a contagem de perguntas seguidas sem resposta. Não encontrado e indisponível não mudam a contagem.
- **CT-228** O pedido para marcar ou mudar as próprias férias, com ou sem data, recebe um texto fixo com qualquer `RM_SOURCE`. Não consulta o RM, não gera lacuna, não muda a contagem e não cita a data. "Quero marcar", sem citar férias, só vale logo depois de uma resposta sobre elas.
- **CT-229** "Quero falar" e "não entendi", como frase inteira, explicam como chamar o atendente, sem lacuna e sem transferir.
- **CT-230** Da segunda mensagem seguida não entendida em diante, a resposta também oferece o atendente, sem transferir, mesmo depois de reiniciar a API. "Quero saber", sem dizer o quê, não chama o Claude.
- **CT-231** As linhas de benefícios são traduzidas pelo código do evento, nunca pela descrição. A assiduidade vem marcada como ligada ao salário, e do seguro de vida só sai se consta. Folha com mais de 2 meses vem sem valores. Código desconhecido ou repetido, folhas misturadas e valor negativo tornam a resposta indisponível.
- **CT-232** A pergunta da pessoa sobre o próprio vale alimentação, vale refeição, vale transporte, odontológico, assiduidade ou seguro de vida é reconhecida sem IA. Regra geral, data do depósito, saldo do cartão, plano de saúde e outra pessoa não são reconhecidos. Quem escreve só "vale" recebe a pergunta "qual vale?", sem consulta, sem lacuna e sem contar para o transbordo; a resposta curta só vale na mensagem seguinte, mesmo depois de reiniciar a API.
- **CT-233** A resposta de benefícios é um texto fixo, só do assunto perguntado, com o mês da folha. Nenhuma frase do RM diz só "vale": sempre vale alimentação, vale refeição ou vale transporte. Quem pergunta do vale alimentação ou do vale refeição recebe só ele, com o aviso de que o outro aparece na folha, se aparecer. O total só vem quando a pessoa pede os dois, os três ou a divisão. Quem pede todos os benefícios recebe os que aparecem na folha, sem total. O valor do seguro nunca aparece. Sem lançamento, sem folha, folha antiga e indisponível têm texto próprio, e nenhum diz que a pessoa não tem direito.
- **CT-234** O chat só consulta os benefícios com `RM_SOURCE=simulated`; com `none` ou `sqlserver`, a pergunta segue o caminho de antes. A pergunta e a resposta não vão para o Claude, o log nem as listas, nem depois de reiniciar a API. No banco, a resposta vira o texto substituto, a pergunta fica mascarada na tabela de mensagens, e o estado da conversa só tem a marca. O log não diz qual benefício foi perguntado. Só a resposta com dados zera a contagem de perguntas sem resposta. "Quero marcar", logo depois, não é tratado como férias.
- **CT-235** A linha de pagamento só traz o salário de mensalista, o FGTS dos contratos N e R (8% da base) e os totais que fecham, com tolerância de 1 centavo. Valor ausente nunca vira zero. Folha com mais de 2 meses vem sem valores, e o cadastro continua valendo. Mais de uma linha, valor negativo ou folha pela metade tornam a resposta indisponível. O que mostra o salário ou permite calculá-lo vem marcado. A consulta só usa as colunas previstas do cadastro.
- **CT-236** A pergunta da pessoa sobre o próprio salário, último pagamento, INSS, Imposto de Renda, FGTS, dia do pagamento, banco ou tempo de trabalho é reconhecida sem IA. Regra geral, outra pessoa, férias, rescisão, empréstimo, holerite, banco de horas, horário e pergunta com mais de um assunto não são. Quem cita salário, pagamento, INSS, Imposto de Renda, FGTS ou 13º sem ser reconhecido recebe um texto fixo, com pergunta de exemplo que é reconhecida (CT-248).
- **CT-237** A resposta de pagamento e cadastro é um texto fixo, só do assunto perguntado, que termina oferecendo o atendente. O tempo de trabalho vem em anos e meses completos, pelo dia de Brasília. Agência, conta e saldo do FGTS nunca são mostrados. Dado fora da regra, folha antiga, não encontrado e indisponível têm texto próprio, sem valores.
- **CT-238** O chat só consulta o pagamento com `RM_SOURCE=simulated`; com `none` ou `sqlserver`, tudo segue como antes, inclusive o texto de dados pessoais, nas camadas 4 e 7. A pergunta e a resposta não vão para o Claude, o log nem as listas, nem depois de reiniciar a API. No banco, a resposta vira o texto substituto. Só a resposta com dados zera a contagem. Ofensa junto com o assunto continua gerando o alerta. Com `simulated`, a pergunta escrita antes da identificação é respondida logo depois dela, em todos os assuntos, mesmo a mais curta ("meu salário").
- **CT-239** O 13º mostra só as parcelas pagas, com o valor líquido, do ano mais recente que tem pagamento, e nunca calcula nem estima a que falta. Se o ano é anterior ao atual, avisa que o atual ainda não aparece. Folha sem parcela identificada, parcela repetida, líquido ausente ou conta que não fecha (tolerância de 1 centavo) resultam em "não consigo mostrar com segurança", sem nenhum valor. Os valores vêm marcados como ligados ao salário.
- **CT-240** A pergunta da pessoa sobre o próprio 13º, com "13", "13º" ou "décimo terceiro", com e sem acento, é reconhecida sem IA e segue as regras de CT-238: só consulta com `RM_SOURCE=simulated`, é respondida logo depois da identificação, e nenhum valor vai para o banco, o log ou o Claude. Regra geral, outra pessoa, outro ano, outro assunto junto e o dia 13 não consultam.
- **CT-241** Com `RM_SOURCE=simulated`, a pessoa é identificada pelo RM: primeiro o celular, com ou sem 55 e com ou sem o 9, e depois o nascimento e os 3 dígitos do CPF. Só vale vínculo ativo; o prestador avulso (situação U, tipo O) passa como PJ. As consultas aos dados usam a coligada e a chapa que vieram da identificação. Com `none` ou `sqlserver`, vale a lista fictícia, sem consulta. A saudação não diz o nome em nenhum modo.
- **CT-242** As regras de 3 tentativas, bloqueio e dúvida guardada valem também com o RM. RM fora do ar, no primeiro contato ou na confirmação, avisa e não conta tentativa. Data que não existe conta, sem consultar. Duas pessoas com os mesmos dados não são identificadas, e o atendente é oferecido. Com mais de um vínculo, nenhum dado pessoal é consultado.
- **CT-243** A identificação pelo RM vale 24 horas (`RM_VERIFICATION_TTL_HOURS`), mesmo com a sessão fora da memória. Depois do prazo, ou de um reinício, os dados são pedidos de novo e a conversa continua. Se quem confirma é outra pessoa no mesmo celular, começa outra conversa, sem nada da anterior.
- **CT-244** Contrato e nível só saem dos códigos e dos cargos conhecidos. Sem um deles, a pergunta que depende da regra recebe "ainda não sei qual regra vale para você", sem Claude, lacuna nem transbordo; o que não depende continua respondido.
- **CT-245** Banco, arquivo de estado e log não têm telefone, chapa, CPF, nascimento nem nome vindos do RM: há um código no lugar do telefone e da pessoa e `[NOME]` no lugar do nome. Ao Claude também só vai a marca. A API não sobe com `simulated` sem uma `IDENTITY_SECRET` de 32 caracteres, e o erro não mostra o valor.
- **CT-246** O `rm:check identity` pergunta os dados sem mostrá-los, não os aceita no comando e diz só se a pessoa foi reconhecida, quantos vínculos há e o contrato e o nível de cada um. Não depende da `IDENTITY_SECRET`.
- **CT-247** Logo depois de uma resposta de férias, benefícios, pagamento ou 13º, uma continuação curta que cita outro assunto do RM ("e refeição?", "e o INSS?", "e as férias?") é respondida com os dados da pessoa. Vale só na mensagem seguinte, com lista fechada e um assunto por vez. "E o do João?" não consulta. "E alimentação separado de refeição?" mostra os dois valores.
- **CT-248** A pergunta sobre o valor ou o desconto do próprio seguro de vida, mesmo com "segura", diz só se ele consta na folha. "Só mostro os seus próprios dados" sai apenas quando a pergunta parece ser sobre outra pessoa; nos outros casos não reconhecidos, o agente diz que não entendeu e sugere duas perguntas.
- **CT-249** Das dúvidas escritas antes da identificação (até 3, inclusive sobre férias, benefícios, pagamento e 13º), o agente responde a última que entende e cita só o assunto das outras, sem valor. Uma confirmação errada não as apaga. Só "vale" recebe a pergunta "qual vale?".
- **CT-250** "Sim", logo depois de "Quer que eu responda?", responde a dúvida oferecida; "não" encerra a oferta. Ela só vale na mensagem seguinte, ou depois da resposta a "qual vale?". Nenhum valor vai para o banco, o log ou o Claude.
- **CT-251** Salário, último pagamento, INSS, Imposto de Renda, FGTS do mês, banco, assiduidade e 13º só aparecem com uma confirmação de no máximo 30 minutos (`RM_SALARY_VERIFICATION_TTL_MINUTES`). Depois, o agente pede os dados sem consultar o RM. Os outros assuntos seguem com as 24 horas. A lista de todos os benefícios sai sem a assiduidade e diz como vê-la.
- **CT-252** A pergunta que esperava é respondida depois da confirmação, que renova os dois prazos. Valem as mesmas tentativas e o mesmo bloqueio, e RM fora do ar não conta. Outro assunto é atendido normalmente. Se outra pessoa confirma, a conversa é nova, sem a pergunta. Os dados e o valor não são gravados.
- **CT-253** O pedido de dados de outra pessoa, por nome, chapa ou "outros funcionários", é recusado com qualquer `RM_SOURCE`. No terceiro da conversa sai um alerta só, sem trecho e sem ligação com a mensagem, e daí em diante a resposta leva o aviso. A contagem continua depois de reiniciar. Ninguém é bloqueado nem transferido. Nenhuma pergunta da avaliação da busca é confundida.
- **CT-254** O Claude recebe `[NOME]` no lugar do nome da pessoa em tudo. Na resposta, a marca e as variações simples viram o primeiro nome; as outras saem, sem sobra de pontuação. Sem a marca, o nome não é incluído.

### 5.16 Apoio à demonstração (simulador)

- **CT-98** O simulador mostra cada resposta num balão e, com `respostas: []`, mostra só a mensagem do colaborador.
- **CT-99** Com a API fora do ar, o simulador avisa e volta sozinho em até 15 s depois que ela responde.
- **CT-100** O roteiro de demonstração roda de ponta a ponta no Chrome e no Edge.

## 6. Lacunas

As lacunas L-01 a L-17 estão em [01-revisao-do-recurso.md](01-revisao-do-recurso.md#4-lacunas). As que afetam diretamente este plano:

| Lacuna | Efeito no teste |
| --- | --- |
| L-01, L-02, L-03 | O resultado esperado das respostas sobre VA proporcional, participação no plano e VA de estagiário não pode ser confirmado; os casos verificam o texto da base, não a regra real. |
| L-05 | CT-55 (tom) é avaliado contra o prompt atual, não contra o tom de voz oficial. |
| L-07 | CT-26 verifica o horário escrito em `messages.ts`, ainda não confirmado. |
| L-08 | CT-159, CT-163 e CT-167 a CT-171 só podem ser testados com dados fictícios até a decisão sobre os prazos: os atuais são provisórios. |
| L-09 | CT-13, CT-14, CT-101 e CT-102 seguem a regra implementada (perfil, 30 minutos); a duração ainda depende de confirmação do RH. |
| L-10 | O limite de 500 ms (CT-94) é uma referência da equipe de teste, não um requisito do negócio. |
| L-12 | CT-53 a CT-55 dependem de julgamento; falta critério de aceite. |
| L-13 | CT-40 é exercitado com uma cópia da base em memória, porque nenhum item real é sensível. |
| L-15 | Os casos de alerta de conduta verificam a regra atual, que também marca quem relata uma ofensa. A regra precisa da decisão do RH antes do piloto. |
| L-16 | CT-175 e CT-178 verificam o texto provisório da admissão até o dia 15, não a regra real. Quando o RH confirmar, mudam junto com `admission-rule.ts`. |
| L-17 | CT-253 verifica o alerta com o tipo provisório `burla`. O prazo das mensagens e quem vê o alerta ainda não têm regra para testar. |

## 7. Riscos

### 7.1 Riscos de produto

Os riscos R-01 a R-12 estão em [01-revisao-do-recurso.md](01-revisao-do-recurso.md#5-riscos-de-produto). Prioridade de teste derivada deles:

| Risco | Condições que o mitigam | Prioridade |
| --- | --- | --- |
| R-01 Resposta errada com confiança | CT-41, CT-43 a CT-47, CT-53 a CT-55, CT-175, CT-177 a CT-183, CT-190 a CT-195, CT-197, CT-199 a CT-207, CT-209, CT-211 a CT-215, CT-244 | Alta |
| R-03 Contorno do bloqueio (tratado) | CT-13, CT-14, CT-62, CT-101 a CT-104, CT-242 | Alta |
| R-05 Exposição de dados | CT-16, CT-48, CT-67, CT-71, CT-89, CT-92, CT-184, CT-208, CT-216, CT-218, CT-220, CT-221, CT-223, CT-224, CT-226, CT-231, CT-232, CT-234 a CT-243, CT-245 a CT-254 | Alta |
| R-06 Burla | CT-21, CT-33 a CT-35 | Alta |
| R-07 Dependência da Anthropic | CT-45, CT-50, CT-51, CT-95 | Alta |
| R-08 Política da Meta | CT-77, CT-78, CT-96 (um balão por resposta, custo) | Média |
| R-09 Busca lexical | CT-37, CT-44 | Média |
| R-10 Excesso de transbordos | CT-24, CT-28, CT-31, CT-57 a CT-59 | Média |
| R-13 Dado pessoal respondido com item de benefício (tratado) | CT-28, CT-118, CT-121, CT-122, CT-128, CT-130 | Alta |
| R-14 Resposta pronta de um só tema para pergunta composta (tratado) | CT-127 | Alta |

### 7.2 Riscos de projeto

| ID | Risco | Mitigação |
| --- | --- | --- |
| RP-01 | Respostas do RH às lacunas atrasam e os resultados esperados mudam depois da execução | Registrar a versão da base usada em cada execução |
| RP-02 | Gasto com o Claude nos testes manuais | Workspace próprio com limite mensal e orçamento diário |
| RP-03 | Testes manuais de qualidade da IA dependem de um único avaliador | Revisão cruzada por alguém do RH |
| RP-04 | Estado em memória mistura execuções manuais | Reiniciar a API antes de cada bloco de casos manuais |
