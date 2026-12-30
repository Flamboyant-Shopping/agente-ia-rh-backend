# Glossário do código (português → inglês)

Referência da migração do código para inglês. Enquanto a migração não termina, o código mistura os dois idiomas: a coluna "Português" é o nome de hoje e a coluna "Código" é o nome que ele passa a ter.

## Regra de idioma

- **Inglês:** todo o código, inclusive os termos do negócio: pastas, arquivos, tipos, funções, variáveis, constantes, campos e valores dos JSON, rotas, campos e valores da API, códigos de erro, variáveis de ambiente, scripts do `package.json` e mensagens de log.
- **Português:** comentários; nomes dos testes (`describe` e `it`); documentação (`docs/`, `README.md`, `CLAUDE.md`); textos mostrados ao colaborador e ao RH (`mensagens.ts`, o `message` dos erros da API, o conteúdo da base e os nomes dos temas); os prompts do Claude (sistema, reescrita, resumo) e as descrições do esquema da saída estruturada; os termos dos temas (`keywords`), as regex que reconhecem o texto do colaborador e os comandos que ele digita ("sair", "encerrar atendimento"). Muda só o nome da constante, nunca o conteúdo.
- **Ficam como estão:** CLT, PJ, DP, RM e CPF; os ids dos itens existentes (`va-valor`, `ps-esgo`...); os ids dos perfis de demonstração (`ana`, `bruno`, `carla`, `diego`). Itens novos recebem id em inglês.
- **Erros da API:** `{ code, message }`, com `code` em inglês em UPPER_SNAKE e `message` em português.
- **Estado salvo** (`dados-runtime/estado.json`): zerado uma vez na troca de formato, sem conversão.

## Esteira e camadas

| Português | Código | Observação |
|---|---|---|
| esteira | `pipeline` | |
| camada | `layer` | |
| camada 1, recepção e controle | `control` | `layer1-control` |
| camada 2, identificação | `identification` | `layer2-identification` |
| camada 3, atendimento humano ativo | `humanAgent` | `layer3-human-agent` |
| camada 4, comandos e mensagens padrão | `commands` | `layer4-commands` |
| camada 5, filtro de segurança | `safety` | `layer5-safety` |
| camada 6, respostas aprovadas | `approvedAnswers` | `layer6-approved` |
| camada 7, resposta gerada | `generatedAnswer` | `layer7-generated` |
| camada 8, sem certeza | `uncertain` | `layer8-uncertain` |
| trilha / passo da trilha | `trace` / `traceStep` | |
| resultado do passo | `outcome` | valores em "Valores" |
| atendente | `humanAgent` | nunca `agent`: o projeto já é um agente de IA |
| transbordo / transbordo automático | `handoff` / `autoHandoff` | |
| lacuna | `gap` | |
| alerta | `alert` | |
| temas internos (sem lacuna) | `INTERNAL_TOPICS` | condução, fora de escopo e dado pessoal |
| condução da conversa | `conversationFlow` | valor `conversation-flow` |
| fora de escopo | `outOfScope` | valor `out-of-scope` |
| dado pessoal | `personalData` | valor `personal-data` |
| continuação | `followUp` | `isFollowUp`; `hasFollowUpSignal` é só o sinal escrito |
| dia da admissão / período | `admission` / `AdmissionPeriod` | `early` (até o dia da compra, regra provisória L-16), `late` (depois) e `unclear`, em `admission-rule.ts`; texto fixo `messages.earlyAdmission` |
| caso específico | `specificCase` | |
| pergunta composta | `compoundQuestion` | |
| lista de benefícios | `benefitsList` | |
| assunto de Pessoas / assunto sem conteúdo | `peopleSubject` / `uncoveredSubject` | `ASSUNTOS_PESSOAS` → `PEOPLE_SUBJECTS` |
| mensagem padrão | `standardMessage` | saudação, cortesia, agradecimento, "ok" |
| saudação / cortesia / agradecimento / ciente | `greeting` / `courtesy` / `thanks` / `acknowledgment` | |
| abertura | `opening` | |
| não entendi / sem informação | `notUnderstood` / `noInformation` | `notUnderstoodOffer`: a oferta do atendente, da segunda vez seguida em diante |
| quero falar / a pessoa não entendeu | `talkOrAsk` | `isTalkOrConfused`, na camada 4: explica como chamar o atendente, sem transferir |
| pedido incompleto | `isIncompleteRequest` | "quero saber", sem dizer o quê: recebe `notUnderstood`, sem chamar o Claude |
| pergunta anterior | `previousQuestion` | a última do histórico, sem contar a identificação |
| mensagem vazia / longa | `emptyMessage` / `longMessage` | |
| excesso de mensagens | `tooManyMessages` | |
| contexto / resultado (da camada) | `context` / `layerResult` | |

## Identificação, controle e custo

| Português | Código | Observação |
|---|---|---|
| identificação | `identification` | a camada 2 |
| confirmação (nascimento + CPF) | `verification` | `pedirConfirmacao` → `askVerification` |
| data de nascimento | `birthDate` | |
| dígitos do CPF | `cpfPrefix` | |
| bloqueio / bloqueado / bloquear / desbloquear | `lockout` / `locked` / `lock` / `unlock` | |
| tentativa errada | `failedAttempt` | `tentativasErradas` → `failedAttempts` |
| bloqueado até | `lockedUntil` | |
| limite por minuto / limite excedido | `rateLimit` / `rateLimitExceeded` | |
| mensagens no minuto | `messagesInLastMinute` | |
| orçamento diário | `dailyBudget` | |
| gasto | `spent` | `gastoUsd` → `spentUsd`, `gastoHojeUsd` → `spentTodayUsd` |
| custo | `cost` | `custoUsd` → `costUsd` |
| gasto do dia (formato salvo) | `DailySpend` | antes `GastoDoDia`; os campos gravados `dia` e `gastoUsd` só mudam na etapa dos dados |
| dia em São Paulo | `dayInSaoPaulo` | antes `diaEmSaoPaulo` |
| gasto de hoje / esgotado / zerar / somar | `spentTodayUsd()` / `isExhausted()` / `reset()` / `add()` | métodos de `DailyBudget`; antes `gastoHojeUsd()`, `esgotado()`, `zerar()`, `somar()` |
| exportar / restaurar | `snapshot()` / `restore()` | métodos de `DailyBudget`; antes `exportar()`, `restaurar()` |
| ao mudar / limite | `onChange` / `limitUsd` | opções de `DailyBudget`; antes `aoMudar`, `limiteUsd` |
| mascarar dados pessoais | `maskPersonalData` | |
| CPF após palavra / CPF completo / CPF parcial | `CPF_AFTER_WORD` / `FULL_CPF` / `PARTIAL_CPF` | regex de `mask.ts`, o conteúdo não muda; antes `CPF_APOS_PALAVRA`, `CPF_COMPLETO`, `CPF_PARCIAL` |
| data com ano / data curta / telefone | `DATE_WITH_YEAR` / `SHORT_DATE` / `PHONE` | regex de `mask.ts`, o conteúdo não muda; antes `DATA_COM_ANO`, `DATA_CURTA`, `TELEFONE` |
| sessão / estado da sessão | `session` / `sessionState` | |
| histórico / troca | `history` / `turn` | |
| última resposta | `lastAnswer` | só os ids dos itens (`usedItemIds`), conferidos na base da mensagem |
| dúvida pendente | `pendingQuestion` / `wasPending` | escrita antes da confirmação; a que será respondida sai de `choosePendingQuestion`, em `src/pipeline/pending-questions.ts` |
| dúvidas oferecidas / aceitar / recusar a oferta | `offeredQuestions` / `acceptsOffer` / `offerDeclined` | as que "Você também perguntou sobre…" cita; "sim" responde, só na mensagem seguinte |
| memória da conversa / resumo / reescrita | `conversationMemory` / `summary` / `rewrite` | |
| janela de trocas | `TURN_WINDOW` | antes `JANELA_TROCAS` |
| resumidor | `Summarizer` | antes `Resumidor` |
| troca de conteúdo | `isContentTurn` | antes `ehTrocaDeConteudo` |
| memória da sessão / apagar memória / limpar memórias | `memoryFor` / `deleteMemory` / `clearMemories` | antes `memoriaDa`, `apagarMemoria`, `limparMemorias` |
| precisa reescrever / reescrever pergunta | `needsRewrite` / `rewriteQuestion` | antes `precisaReescrever`, `reescreverPergunta` |
| pergunta reescrita | `rewrittenQuestion` | tipo `RewrittenQuestion { question, costUsd }`, antes `PerguntaReescrita { pergunta, custoUsd }` |
| gerador / roteirizado | `generator` / `scripted` | |
| modo da LLM | `llmMode` | |
| chamada ao Claude | `llmCall` | tipos em "Valores" |
| armazenamento / estado salvo / estado em execução | `storage` / `persistedState` / `runtimeState` | |
| esquema do estado salvo / estado vazio | `stateSchema` / `emptyState` | antes `estadoSchema`, `estadoVazio`; as chaves gravadas só mudam na etapa dos dados |
| estado salvo (tipo) | `PersistedState` | antes `EstadoPersistido` |
| registro do armazenamento | `StorageLogger` | antes `RegistroArmazenamento` |
| carregar / salvar | `load` / `save` | métodos de `StateStorage` (`load` também em `RuntimeState`); antes `carregar`, `salvar` |
| aguardar gravações / desligar | `waitForWrites` / `shutdown` | métodos de `RuntimeState`; antes `aguardarGravacoes`, `desligar` |
| registros (alertas e lacunas) | `records` | |
| opções do log / pacote instalado | `buildLoggerOptions` / `isPackageInstalled` | em `src/logger-options.ts` |
| banco de dados / cliente do banco | `database` / `DatabaseClient` | em `src/database/`; criação em `createPrismaClient`, tipo `DatabaseClientFactory` |
| conexão com o banco / banco disponível | `DatabaseConnection` / `isDatabaseAvailable` | métodos `start`, `stop` e `isAvailable`; definida em `setDatabase`; registro em `DatabaseLogger` |
| conversa / mensagem (no banco) | `Conversation` / `Message` | tabelas `conversations` e `messages`; tipos `StoredConversation` e `StoredMessage`, em `src/database/conversation.ts` |
| canal / situação da conversa / autor | `channel` / `status` / `author` | valores em "Valores" |
| última mensagem | `lastMessageAt` | coluna `last_message_at` |
| estado da conversa (JSON gravado) | `ConversationState` | validado por `conversationStateSchema`, com `version` |
| tabelas de conversas | `ConversationRepository` | `PrismaConversationRepository`; nos testes, `MemoryConversationRepository` |
| gravador das conversas | `ConversationRecorder` | métodos `save`, `close`, `find`, `flush` e `waitForWrites` |
| retomar a conversa / abrir a sessão / encerrar a conversa | `findOrResumeSession` / `openSession` / `closeConversation` | em `src/pipeline/conversation-persistence.ts` |
| gravar a troca / gravar a etapa do atendente | `recordExchange` / `recordHumanAgentStep` | |
| validade da identificação / precisa confirmar de novo | `VERIFICATION_TTL_MINUTES` / `needsReverification` | |
| voltar para o atendente | `returnToHumanAgent` | depois da nova confirmação |
| texto que pode ser gravado / dados de confirmação | `toStorableText` / `hasVerificationData` | em `src/security/` |
| texto sem os dados de confirmação / só os dados | `withoutVerificationData` / `onlyData`, `onlyVerificationData` | é a versão que vai para a busca, a memória e o Claude |
| mensagem como foi escrita / troca que não pode ser gravada | `originalMessage` / `notStorable` | decide a gravação; nunca vai para a busca ou o Claude |
| dados já confirmados (texto fixo) | `alreadyVerified` | em `messages.ts` |
| texto fixo da mensagem não gravada | `NOT_STORED_TEXT` | "[MENSAGEM NÃO GRAVADA]", só na tabela `messages` e no trecho dos alertas |
| registros da conversa | `ConversationRecords` | lacunas, alertas e gasto gravados com ela; `noRecords`, `takeRecords`, `restoreRecords` |
| lacuna / alerta (no banco) | `Gap` / `Alert` | tabelas `gaps` e `alerts`; tipos `StoredGap`, `StoredAlert` e `AlertRow` (com o texto da mensagem) |
| tentativas de identificação (no banco) | `IdentificationAttempts` | tabela `identification_attempts` |
| gasto por chamada (no banco) | `LlmUsage` | tabela `llm_usage`; registro em `recordLlmUsage` |
| tabelas de registros | `RecordsRepository` | `PrismaRecordsRepository`; nos testes, `MemoryRecordsRepository` |
| conciliação com o banco | `StateReconciliation` / `reconcile` | em `src/storage/`; método `sync`, interface `StateSync` |
| Claude suspenso | `isSuspended` / `setSuspended` | gasto do dia desconhecido, em `DailyBudget` |
| juntar tentativas / ainda não gravadas | `mergeEmployeeControl` / `unsyncedAttempts` | `markAttemptsSynced` marca as gravadas |
| última mudança (arquivo de estado) | `updatedAt` | gravada como `atualizadoEm`, como as outras chaves do arquivo |
| tipo e código do erro | `errorLabel` | o que o log pode mostrar de uma falha do banco |
| monitor das chamadas ao Claude / tipo da falha | `LlmMonitor` / `LlmFailureKind` | em `src/pipeline/llm-monitor.ts`; `classifyLlmFailure`, `recordFailure`, `recordSuccess` |
| última chamada ao Claude falhou | `lastLlmCallFailed` | campo do `GET /api/health`, já em inglês |
| exclusão por prazo / configuração | `retention` / `RetentionPolicy` | em `src/retention/`; variáveis `RETENTION_*`, modos `off`, `simulate` e `delete` |
| rotina da exclusão / situação | `RetentionJob` / `RetentionStatus` | campo `retention` do `GET /api/health`: `mode`, `lastCompletedAt`, `lastRunFailed`, `configInvalid` |
| data limite | `cutoff` | o que for anterior está vencido; `cutoffsFor`, `assertSafeCutoff` |
| tabelas da exclusão | `RetentionRepository` | `PrismaRetentionRepository`; nos testes, `MemoryRetentionRepository` |
| limpar o contexto da conversa | `clearContexts` / `withoutContext` | histórico, memória, resumo, dúvidas pendentes e última resposta |
| esquecer o que venceu (memória) | `forgetExpiredRecords` / `forgetExpiredAttempts` | |
| avaliação / isolamento | `evaluation` / `isolateEnvironment`, `assertNoDatabase` | em `src/evaluation/`; nenhuma avaliação usa o banco |
| limites da busca | `checkSearchLimits` / `SearchMetrics` | em `search-limits.ts`, só para o híbrido com o conjunto inteiro |
| caso da avaliação / falha conhecida | `EvaluationCase` / `knownFailure` | em `cases.ts`; a falha conhecida não reprova, e `fixed` avisa que passou a acertar |
| medição de uma pergunta / decisão | `SearchMeasure` / `SearchDecision` | em `search-measure.ts`: `approved`, `generated` e `uncertain` (camadas 6, 7 e 8) |
| referência da busca / resultado da pergunta | `SearchReference` / `SearchOutcome` | em `search-reference.ts`; arquivo `test/evaluation/search-reference.json`, gravado por `eval:search-reference` |
| custo máximo | `maxCostUsd` | opção da avaliação com o Claude, em `claude-run.ts`; o controle do gasto é `CostGuard` |
| usuário da API no banco | `appUser` | `setupAppUser`, em `prisma/app-user.mjs`; no banco, `agente_rh_app` |

## Colaborador e dados de RH

| Português | Código | Observação |
|---|---|---|
| colaborador, perfil | `employee` | `perfilId` → `employeeId`. Nunca `collaborator` (falso cognato) nem `profile` |
| perfil cadastrado / não cadastrado | `RegisteredEmployee` / `UnregisteredEmployee` | |
| cadastrado / fictício | `registered` / `fictional` | |
| nome / primeiro nome / telefone | `name` / `firstName` / `phone` | |
| cargo | `jobTitle` | |
| nível | `level` | valores em "Valores" |
| contrato | `contractType` | valores em "Valores" |
| área (do colaborador) | `department` | |
| unidade | `unit` | |
| coligada | `company` / `companyCode` | número; no RM, `CODCOLIGADA`. A fictícia é a 99 |
| chapa | `employeeNumber` | texto, com os zeros à esquerda; no RM, `CHAPA`. Com a coligada, `EmployeeKey` |
| público do item | `audience` | |
| buscar perfil | `findEmployee` | |
| itens para o perfil / filtro de público | `itemsForEmployee` / `audienceFilter` | |
| controle por perfil | `employeeControl` | tentativas, bloqueio e limite por minuto |

## TOTVS RM

Em `src/rm/`. Os nomes das colunas do RM ficam em português só no SQL (`query-catalog.ts`) e na tradução das linhas (arquivos `*-rows.ts`).

| Português | Código | Observação |
|---|---|---|
| fonte do RM | `RmSource` | `NoRmSource`, `SimulatedRmSource` e `SqlServerRmSource`; a escolha é a variável `RM_SOURCE`, em `createRmSource` |
| resultado da consulta | `RmResult` | `ok`, `not-found` (nenhum registro encontrado) ou `unavailable`, com o motivo em `RmUnavailableReason` |
| catálogo de consultas | `RM_QUERIES` / `CatalogQuery` | tabelas permitidas em `RM_TABLES` |
| conexão com o RM | `RmConnection` / `connectSqlServer` | único lugar que usa a biblioteca `mssql` |
| conferência de acesso | `accessCheck` / `checkAccess` | `read-only` ou `can-write` |
| espera para tentar de novo | `RETRY_DELAY_MS` | 30 segundos |
| fonte com log e situação | `MonitoredRmSource` / `RmStatus` | campo `rm` do `GET /api/health`: `source` e `lastQueryOk` |
| comando de conferência | `runRmCheck` | comando `rm:check` |
| chapa fictícia | `SimulatedRegistration` | `isPrimary` marca a principal do perfil, a que a identificação encontra |
| pessoa / vínculo do cadastro simulado | `SimulatedPerson` / `SimulatedLink` | `SIMULATED_PEOPLE`, com os códigos como estão no RM |
| acesso do chat ao RM | `chatSource` | em `chat-source.ts`, com a trava dos dados reais: só a fonte simulada. Usado por `findRegistration`, `findEmploymentLinks` e as funções `findOwn...` |
| celular no cadastro | `findRegistration` / assunto `registration` | só diz quantos vínculos ativos têm o celular, e não de quem são |
| vínculo | `EmploymentLink` | `findEmploymentLinks`, traduzido por `toEmploymentLinks`; assunto `identity` no log |
| DDD / últimos 8 dígitos do celular | `areaCode` / `lastDigits`, em `PhoneKey` | `parsePhone`, em `phone.ts`; com o nascimento e o CPF, `IdentityKey` |
| código da pessoa | `personCode` | `CODPESSOA`; nunca é gravado |
| contrato / nível / primeiro nome pelo RM | `toContractType` / `toLevel` / `toFirstName` | em `employee-profile.ts`; `null` quando o código ou o cargo não está nas listas |
| situação do vínculo / tipo de contrato (simulados) | `statusCode` / `contractCode` | `CODSITUACAO` e `CODTIPO` |
| identidade confirmada | `Identity` | em `src/pipeline/identities.ts`, só em memória; `saveIdentity`, `identityOf`, `forgetIdentity` |
| quem escreveu, antes de confirmar | `contact` / `isPending` | `toContact`; com o RM, só o celular |
| conferir os dados no RM | `verifyIdentity` / `VerificationOutcome` | `verified`, `mismatch`, `unavailable` ou `ambiguous` (mais de uma pessoa com os mesmos dados) |
| última confirmação / validade | `verifiedAt` / `RM_VERIFICATION_TTL_HOURS` | `verifiedAt` conta os dois prazos: o geral, em horas, e o dos dados ligados ao salário |
| confirmação recente | `hasRecentVerification` / `RM_SALARY_VERIFICATION_TTL_MINUTES` | em `identities.ts`; exigida por `needsRecentVerification` (`own-data-question.ts`) |
| pergunta à espera da nova confirmação | `heldQuestion` / `HeldQuestion` | na sessão, só em memória; `isNext`: a próxima mensagem é a primeira depois do pedido |
| mensagem que só traz a confirmação / par completo | `isVerificationReply` / `hasVerificationPair` | em `verification-data.ts` |
| pedido de dados de outra pessoa | `asksAboutAnotherPerson` / `otherPersonRequests` | em `src/pipeline/other-person.ts`; o contador fica na sessão, e o texto fixo é `messages.otherPersonData` |
| pedidos repetidos sobre outras pessoas | `OTHER_PERSON_LIMIT` / `otherPersonAlert` | alerta `burla`, sem trecho (`recordOtherPersonAlert`), e `messages.repeatedOtherPersonRequests` |
| coligada e chapa da identificação | `rmKey` | ausente com mais de um vínculo (`severalEmploymentLinks`) |
| identificador opaco | `opaqueId` | HMAC com a `IDENTITY_SECRET`, em `src/security/identity.ts`; `personId` é o da pessoa |
| nome da própria pessoa / marca do nome | `ownName` / `NAME_MARK` | "[NOME]", em `own-name.ts`; `withoutOwnName` tira e `withOwnName` devolve o primeiro nome que veio do RM. Para o Claude, em todos os modos: `withNameMark` tira e `restoreOwnName` devolve |
| perfil incompleto / itens incertos | `dependsOnMissingProfile` / `uncertainItems` | falta o contrato ou o nível; texto `unknownRule` |
| pergunta sobre as próprias férias | `isOwnVacationQuestion` | em `src/pipeline/vacation-question.ts` |
| pedido para marcar férias | `isVacationBooking` | em `src/pipeline/vacation-booking.ts`; texto fixo `messages.vacationBooking`, sem consultar o RM |
| resposta de férias | `toVacationReply` / `VacationReply` | textos em `messages.vacation`; `hasData`: há ao menos um período calculado |
| texto substituto | `storedReply` | gravado no lugar da resposta, que só aparece na hora |
| pergunta reservada | `privateQuestion` / `PRIVATE_QUESTIONS` | no histórico, a marca que fica no lugar da pergunta, uma por assunto (`PrivateSubject`): ela não é usada nas mensagens seguintes |
| período de férias (aquisitivo) | `VacationPeriod` | `findVacationPeriods`, traduzido por `toVacationPeriods` |
| início / fim / período completo | `startDate` / `endDate` / `isComplete` | `INICIO_PERIODO`, `FIM_PERIODO`, `PERIODO_COMPLETO` |
| data de referência | `referenceDate` | `DATA_REFERENCIA`: fim da competência da folha |
| situação do cálculo | `calculationStatus` | `SITUACAO_CALCULO`; valores em "Valores" |
| dias acumulados / saldo / dias a marcar | `accruedDays` / `balanceDays` / `daysToSchedule` | `DIAS_ACUMULADOS`, `SALDO`, `DIAS_A_MARCAR`; `null` quando não calculados |
| dias usados / marcados / pedidos | `usedDays` / `scheduledDays` / `requestedDays` | `DIAS_USADOS`, `DIAS_MARCADOS`, `DIAS_PEDIDOS` |
| pergunta sobre os próprios benefícios | `findOwnBenefitQuestion` / `BenefitQuestion` | em `src/pipeline/benefit-question.ts`; benefícios (`Benefit`) `food` (vale alimentação), `meal` (vale refeição), `transport`, `dental`, `attendance` e `life-insurance`; os três primeiros são `Allowance` |
| benefícios pedidos / todos | `RequestedBenefits` / `all` | uma lista de `Benefit` ou todos os que aparecem na folha |
| qual vale | `which-allowance` / `whichAllowance` / `findAllowanceChoice` | a pergunta a quem escreveu só "vale" e a resposta curta a ela, que só vale na mensagem seguinte |
| valor do seguro de vida | `life-insurance-amount` / `QueriedBenefits` | a resposta diz que o seguro consta na folha, sem o valor |
| pergunta sobre os próprios dados | `OwnDataQuestion` / `findOwnDataQuestion` | em `src/pipeline/own-data-question.ts`: junta férias, benefícios, pagamento e 13º; `findAnswerableOwnData`, na camada 4, só devolve algo com a fonte que o chat pode usar |
| continuação de uma resposta do RM | `findOwnDataFollowUp` | "e refeição?", só na mensagem seguinte à resposta |
| pode consultar os dados | `canQueryOwnData` | em `src/rm/chat-source.ts`; confere a trava do chat sem consultar o RM |
| resposta de benefícios | `toBenefitReply` / `BenefitReply` | textos em `messages.benefits`; `hasData`: o assunto perguntado está na folha |
| benefícios da folha | `PayrollBenefits` | `findBenefits`, traduzido por `toPayrollBenefits` pelo código do evento |
| folha recente / antiga | `recent` / `stale` | `payrollStatus`; antiga: mais de `MAX_PAYROLL_AGE_MONTHS` (2) meses |
| mês / ano da folha / data de pagamento | `payrollMonth` / `payrollYear` / `paymentDate` | `MESCOMP`, `ANOCOMP`, `DATA_PAGAMENTO` |
| vale alimentação / vale refeição | `foodAllowance` / `mealAllowance` | eventos 0277 e 0329; os dois juntos, `allowance` |
| vale transporte entregue / desconto | `transportAllowance` / `transportDeduction` | eventos 0032 e 0006 |
| odontológico do titular / de dependentes | `dentalPlanOwn` / `dentalPlanDependents` | eventos 0257 e 0386 |
| assiduidade | `attendanceBonus` | evento 0399; `isSalaryLinked`: ligada ao salário, exige confirmação recente |
| seguro de vida na folha | `hasLifeInsurance` | eventos 0441 e 0442; o valor não sai da tradução |
| pagamento e cadastro | `PaymentData` / assunto `payment` | `findPayment`, traduzido por `toPaymentData`; `null` é "não dá para mostrar com segurança", nunca zero |
| pergunta sobre o próprio pagamento | `findOwnPaymentQuestion` / `PaymentQuestion` | em `src/pipeline/payment-question.ts`; com consulta (`QueriedPayment`) e com texto fixo (`FixedPayment`) |
| salário do cadastro | `salary` | `SALARIO`, só com `CODRECEBIMENTO` M (mensalista) |
| último pagamento | `last-payment` / `RecentPaymentPayroll` | a última folha paga |
| total de créditos / de descontos / valor líquido | `credits` / `deductions` / `net`, em `PayrollTotals` | `PROVENTOS`, `DESCONTOS`, `LIQUIDO`; só quando a conta fecha |
| INSS / Imposto de Renda | `inss` / `incomeTax`, assunto `income-tax` | `INSS`, `IRRF`: o desconto da folha |
| FGTS do mês | `fgtsDeposit`, assunto `fgts` | 8% de `BASEFGTS`, só com `CODTIPO` N ou R |
| saldo do FGTS | `fgts-balance` | texto fixo, sem consulta: não está no RM |
| dia do pagamento | `payment-date` | a data da última folha, e não a da próxima |
| banco / agência ou conta | `bank` / `bank-account` | a agência e a conta nunca são consultadas nem mostradas |
| data de admissão / tempo de trabalho | `admissionDate` / `tenure` | `DATAADMISSAO`; anos e meses completos em `tenureBetween` |
| ligado ao salário | `isSalaryLinked` / `SalaryLinkedAmount` | mostra o salário ou permite calculá-lo; exige confirmação recente |
| 13º | `ThirteenthSalary` / assunto `thirteenth-salary` | `findThirteenthSalary`, traduzido por `toThirteenthSalary`; só o ano mais recente com pagamento |
| 1ª e 2ª parcela do 13º | `installments`, com `first` e `second` / `ThirteenthInstallment` | `TEM_PRIMEIRA` e `TEM_SEGUNDA`; `null` na parcela é "sem pagamento", e em `installments`, "não dá para mostrar com segurança" |
| só os próprios dados | `ownDataOnly` / `findUnrecognizedPayment` / `SuggestedPayment` | cita salário, pagamento, INSS, Imposto de Renda, FGTS ou 13º, não foi reconhecida e parece ser sobre outra pessoa (`seemsAboutAnotherPerson`); responde com um exemplo |
| pergunta sobre pagamento não entendida | `unclearPayment` | o mesmo caso, quando não parece ser sobre outra pessoa |
| dado pessoal ainda sem consulta | `personalDataNotCovered` | texto para holerite, banco de horas e outros, só com a fonte que o chat pode usar |

## Base de conhecimento

| Português | Código | Observação |
|---|---|---|
| base de conhecimento | `knowledgeBase` | o arquivo continua `base.json` |
| base em uso / conteúdo da base | `KnowledgeBase` / `KnowledgeContent` | em `src/knowledge/` e `loader.ts`; `currentKnowledgeBase`, `setKnowledgeBase`, `fileKnowledge` |
| conferir / montar / trocar a base | `parseKnowledge` / `buildKnowledgeBase`, `assembleKnowledgeBase` / `replaceKnowledgeBase` | |
| termos dos temas da base | `TopicKeywords` | por nome do tema; `buildTopicKeywords` |
| índice do TF-IDF | `TfidfIndex` | em `search.ts`; um por base |
| item da base / item público | `KnowledgeItem` / `PublicKnowledgeItem` | |
| tema | `topic` | o item liga ao tema por `topicId` |
| situação do tema | `status` | |
| ordem | `order` | |
| termos do tema | `keywords` | o conteúdo continua em português |
| pergunta principal | `mainQuestion` | |
| variações | `variations` | |
| resposta aprovada | `approvedAnswer` | |
| sensível | `sensitive` | |
| responsável pela revisão / revisado em | `reviewOwner` / `reviewedOn` | |
| observação | `internalNote` | nunca vai para o Claude, o chat ou a API |
| área do item | `area` | valor `DP` mantido |
| trecho da busca / margem | `snippet` / `margin` | `MAX_TRECHOS` → `MAX_SNIPPETS` |
| trecho do log e do alerta | `excerpt` | |
| limiar / similaridade | `threshold` / `similarity` | `score` fica |
| aprovado / relevante | `approved` / `relevant` | marcações do buscador |
| buscador / busca | `retriever` / `search` | |
| nome do buscador | `RetrieverName` | antes `NomeBuscador`; valores em "Valores" |
| resultado da busca | `SearchResult` | antes `ResultadoBusca`; campos `approved` e `relevant` (antes `aprovado` e `relevante`) |
| limiares do buscador | `Thresholds { approved, generated }` | antes `Limiares { aprovada, gerada }` |
| registro do buscador | `RetrieverLogger` | antes `Registro` (em `retriever.ts`) |
| criar buscador | `createRetriever` | antes `criarBuscador` |
| criar buscador com queda para o TF-IDF | `createRetrieverWithFallback` | usado pelo servidor; registro em `FallbackLogger` |
| concordância dos embeddings | `EMBEDDINGS_AGREEMENT` | antes `CONCORDANCIA_EMBEDDINGS` |
| índice / origem no índice | `index` / `source` | |
| metadados do item no índice | `ItemMetadata { itemId, topic, audience, source }` | antes `MetadataItem { itemId, tema, publico, origem }`; valores de `source` em "Valores" |
| documentos do item | `documentsFor` | antes `documentosDo` |
| índice da busca / criar índice | `SearchIndex` / `createSearchIndex` | antes `Indice`, `criarIndice`; campos `documents` e `durationMs` (antes `documentos` e `duracaoMs`) |
| embeddings E5 / criar embeddings | `E5Embeddings` / `createEmbeddings` | antes `EmbeddingsE5`, `criarEmbeddings` |
| embeddings do modelo local (Transformers.js) | `TransformersEmbeddings` | classe própria, no lugar do adaptador do `@langchain/community` |
| híbrido | `hybrid` | |
| confiança | `confidence` | |
| itens usados | `usedItems` (API) / `usedItemIds` (saída do Claude) | |
| item principal | `mainItem` | achado pela camada 6 e passado à 7 |
| versão do item / conteúdo da versão | `KnowledgeItemVersion` / `VersionContent` | tabelas `knowledge_items`, `knowledge_item_versions` e `knowledge_variations` |
| hash do conteúdo | `contentHash` | |
| aprovado por / aprovado em / válido até | `approvedBy` / `approvedAt` / `validUntil` | |
| inativado em | `inactivatedAt` | |
| carga da base / plano da carga | `runLoad` / `planLoad` | comando `knowledge:load` |
| conferência da base | `runCheck` | comando `knowledge:check` |
| comparação da base do banco com a do arquivo | `runCompare` | comando `knowledge:compare` |
| lugar do item na base | `position` | `ItemPosition`, `planPositions`; desempata a busca |
| base publicada (aprovada, no banco) | `PublishedVersion` / `PublishedItem` | `PublishedKnowledgeRepository`; nos testes, `MemoryPublishedKnowledge` |
| itens no prazo / identificação da base lida | `activeOn` / `fingerprintOf` | em `published-knowledge.ts` |
| validade por item / base no dia | `ValidityById` / `knowledgeOn` | em `knowledge-base.ts`; `currentKnowledgeBase` já devolve a base sem os vencidos |
| busca sem os vencidos | `ExcludingRetriever` | retira depois da busca, sem recalcular nada |
| memória no dia / resposta vencida | `asOf`, `MemoryView` / `EXPIRED_REPLY` | em `memory.ts`; prazos em `validUntil` e `summaryValidUntil`, o menor por `earliestDay` |
| leitura da base do banco / situação | `KnowledgeSync` / `KnowledgeStatus` | campo `knowledgeBase` do `GET /api/health`: `source`, `items`, `loadedAt`, `lastReadFailed` |
| origem da base em uso | `KnowledgeOrigin` | `database`, `copy`, `file`, `none` (nenhuma base confiável); a escolha é a variável `KNOWLEDGE_SOURCE` |
| base sem nenhum item / base disponível | `unavailableKnowledge` / `isKnowledgeAvailable` | em `knowledge-base.ts`; o limite é a variável `KNOWLEDGE_COPY_MAX_AGE_HOURS` |
| marca da versão / versões da base | `versionMark` / `VersionsById` | começo do `contentHash`, guardado em cada troca da memória |
| itens de onde um texto saiu / itens enviados ao Claude | `itemVersions`, `summaryItemVersions` / `sentItems` | memória da conversa e contexto da esteira |
| versão com histórico / item com as versões | `StoredVersion` / `VersionedItem` | `KnowledgeVersionRepository`; nos testes, `MemoryVersionRepository` |
| rascunho / substituir o rascunho | `Draft` / `replaceDraft` | comando `draft`, opção `--replace-draft` |
| prévia do rascunho | `runPreview` | comando `preview` |
| aprovar / inativar / devolver versão antiga | `planApproval` / `planInactivation` / `planRestore` | comandos `approve`, `inactivate` e `restore` |
| comandos da base | `ManageCommand` / `runManage` | comando `knowledge:manage` |
| pedido recusado | `CommandRefusal` | a mensagem é mostrada a quem rodou o comando |
| escrito por / inativado por / motivo da inativação | `writtenBy` / `inactivatedBy` / `inactivationReason` | |
| motivo de aprovar com limite descumprido | `limitOverrideReason` | opção `--override-limits` |
| motivo de inativar com limite descumprido | `inactivationOverrideReason` | a mesma opção, em `inactivate` |
| motivo de inativar sem a prévia | `previewSkipReason` | opção `--skip-preview`, em `inactivate` |
| prévia da base sem um item | `runRemovalPreview` | `preview ITEM --without-item` e `inactivate` |
| efeito de um item já inativado | `runRemovedPreview` | `preview ITEM --without-item`; `requireRemoved` acha a última versão em vigor |
| item esperado fora da base / pergunta que piorou | `expectedItemMissing` / `gotWorse` | em `search-limits.ts` |
| descartar rascunho | `planDiscard` | comando `discard`, opção `--confirm` |
| aviso de dado pessoal | `findPersonalData` | em `personal-data-check.ts` |
| cópia local da base | `KnowledgeCopy` | `FileKnowledgeCopy`, em `dados-runtime/knowledge-base.json` |
| gerador dos vetores dos documentos | `DocumentEmbedder` | `embedDocuments` (o modelo gera todos), `createStoredEmbedder` (reaproveita os do banco) |
| vetores no banco / modelo que os gerou | `StoredEmbedding` / `EmbeddingModel` | tabelas `knowledge_embeddings` e `embedding_models` |
| frase fixa do modelo | `PROBE_TEXT` / `probe` | mostra se os arquivos do modelo mudaram com o mesmo nome |
| menciona tema / temas mencionados | `mentionsTopic` / `mentionedTopics` | |
| normalizar / tokenizar | `normalizeText` / `tokenize` | |

**Conversão provisória na busca (etapa 3a):** o buscador já devolve `approved` e `relevant`, mas o tipo `ItemRelevante` (`src/pipeline/search.ts`) ainda usa `aprovado` e `relevante`. Por isso o `pipeline.ts` e o `eval-search.ts` convertem `approved` → `aprovado` e `relevant` → `relevante`. A conversão sai na etapa 3b, quando os tipos do pipeline passarem para o inglês.

## Temas

O `name` continua em português: é o texto mostrado ao colaborador e no front.

| Nome (`name`) | `id` | Situação hoje |
|---|---|---|
| Vale Alimentação / Refeição | `food-meal-allowance` | `pilot` |
| Vale Transporte | `transport-allowance` | `pending-content` |
| Plano Odontológico | `dental-plan` | `pending-content` |
| Assiduidade | `attendance-bonus` | `pending-content` |
| Adicional por Tempo de Serviço | `seniority-bonus` | `pending-content` |
| Day Off | `day-off` | `pending-content` |
| Férias (regras gerais) | `vacation` | `pending-content` |
| Seguro de Vida | `life-insurance` | `pending-content` |
| Plano de Saúde | `health-plan` | `awaiting-decisions` |

Outros termos para itens futuros: Vale Alimentação sozinho `food-allowance`, Vale Refeição sozinho `meal-allowance`, 13º `thirteenth-salary`, PLR `profit-sharing`, holerite e contracheque `payslip`, banco de horas `hour-bank`, adiantamento `salary-advance`, hora extra `overtime`, admissão `hiring`, desligamento `termination`.

## Valores

| Onde | Português | Código |
|---|---|---|
| estado da sessão | `aguardando-confirmacao`, `identificado`, `bloqueado`, `com-atendente` | `awaiting-verification`, `verified`, `locked`, `with-human-agent` |
| resultado do passo da trilha | `passou`, `resolveu`, `pulou` | `passed`, `resolved`, `skipped` |
| modo da LLM | `claude`, `roteirizado`, `fallback`, `orcamento-esgotado` | `claude`, `scripted`, `fallback`, `budget-exhausted` |
| tipo de alerta | `identificacao`, `conduta`, `burla` | `verification`, `misconduct`, `bypass` (já usados no banco) |
| tipo de chamada ao Claude | `reescrita`, `resumo`, `resposta` | `rewrite`, `summary`, `answer` (já usados no banco) |
| ação do atendente | `responder`, `encerrar` | `reply`, `close` |
| autor da mensagem | `atendente`, `bot` | `human-agent`, `bot` |
| canal da conversa (banco) | simulador | `simulator` |
| situação da conversa (banco) | bot, atendente, encerrada | `bot`, `human_agent`, `closed` (com sublinhado: o Prisma não aceita hífen) |
| autor da mensagem (banco) | colaborador, bot, atendente | `employee`, `bot`, `human_agent` |
| situação da versão do item (banco) | rascunho, aprovada, inativa | `draft`, `approved`, `inactive` |
| origem da versão do item (banco) | carga do base.json, alteração por fora dela | `base_json`, `manual` |
| resultado da carga por item | novo, versão nova, igual, conflito, fora do arquivo | `create`, `update`, `unchanged`, `conflict`, `missing` |
| situação do cálculo de férias (RM) | `OK`, `COMPETENCIA_ATRASADA`, `PERIODO_FORA_DO_PADRAO`, `SITUACAO_NAO_TESTADA`, `FALTAS_A_CONFERIR` | `ok`, `stale-payroll-period`, `non-standard-period`, `unsupported-status`, `absences-to-review` |
| temas internos | `conducao`, `fora-de-escopo`, `dado-pessoal` | `conversation-flow`, `out-of-scope`, `personal-data` |
| situação do tema | `piloto`, `a-preencher`, `aguarda-definicoes` | `pilot`, `pending-content`, `awaiting-decisions` |
| nível | `auxiliar`, `assistente`, `encarregado`, `lider`, `analista`, `coordenador`, `gerente`, `estagiario` | `aide`, `assistant`, `supervisor`, `team-lead`, `analyst`, `coordinator`, `manager`, `intern` |
| contrato | `CLT`, `PJ`, `estagio` | `CLT`, `PJ`, `internship` |
| `RETRIEVER` | `tfidf`, `embeddings`, `hibrido` | `tfidf`, `embeddings`, `hybrid` |
| origem no índice | `pergunta`, `variacao` | `question`, `variation` |
| categoria da avaliação | `direta`, `parafrase`, `digitacao-giria`, `continuacao`, `caso-especifico`, `sem-resposta`, `dado-pessoal`, `lista-beneficios`, `composta`, `conducao`, `nao-entendi` | `direct`, `paraphrase`, `typos-slang`, `follow-up`, `specific-case`, `no-answer`, `personal-data`, `benefits-list`, `compound`, `conversation-flow`, `not-understood` |
| id do perfil não cadastrado | `nao-cadastrado` | `unregistered`, só na etapa dos dados, junto com o front |

## Campos dos JSON

| Arquivo | Português | Código |
|---|---|---|
| `perfis.json` → `employees.json` | `nome`, `primeiroNome`, `telefone`, `cadastrado`, `cargo`, `nivel`, `contrato`, `area`, `unidade`, `confirmacao { nascimento, digitosCpf }`, `ficticio` | `name`, `firstName`, `phone`, `registered`, `jobTitle`, `level`, `contractType`, `department`, `unit`, `verification { birthDate, cpfPrefix }`, `fictional` |
| `temas.json` → `topics.json` | `nome`, `ordem`, `situacao`, `termos` | `id` (novo), `name`, `order`, `status`, `keywords` |
| `base.json` (o nome do arquivo fica) | `tema`, `perguntaPrincipal`, `variacoes`, `respostaAprovada`, `publico { contratos, niveis, areas, unidades }`, `sensivel`, `responsavelRevisao`, `revisadoEm`, `observacao` | `topicId`, `mainQuestion`, `variations`, `approvedAnswer`, `audience { contractTypes, levels, departments, units }`, `sensitive`, `reviewOwner`, `reviewedOn`, `internalNote` (`id` e `area` ficam) |
| `test/avaliacao/perguntas.json` → `test/evaluation/questions.json` | `categoria`, `perfilId`, `pergunta`, `esperado`, `origem`, `anterior`, `observacao` | `category`, `employeeId`, `question`, `expected`, `source`, `previous`, `note` |
| `dados-runtime/estado.json` → `runtime-data/state.json` | `orcamento { dia, gastoUsd }`, `perfis { tentativasErradas, bloqueadoAte }` | `budget { day, spentUsd }`, `employees { failedAttempts, lockedUntil }` |

## Rotas da API

| Hoje | Código |
|---|---|
| `GET /api/health` | sem mudança |
| `GET /api/perfis` | `GET /api/employees` |
| `GET /api/temas` | `GET /api/topics` |
| `GET /api/base?perfilId=` | `GET /api/knowledge-base?employeeId=` |
| `POST /api/chat` | sem mudança |
| `POST /api/chat/reiniciar` | `POST /api/chat/reset` |
| `POST /api/chat/desbloquear` | `POST /api/chat/unlock` |
| `POST /api/chat/atendente` | `POST /api/chat/human-agent` |
| `GET /api/alertas` | `GET /api/alerts` |
| `GET /api/lacunas` | `GET /api/gaps` |

## Campos da API

| Rota | Português | Código |
|---|---|---|
| `POST /chat` (entrada) | `perfilId`, `mensagem`, `sessaoId` | `employeeId`, `message`, `sessionId` |
| `POST /chat` (resposta) | `sessaoId`, `respostas`, `camada`, `trilha [{ camada, nome, resultado }]`, `estadoSessao`, `confianca`, `itensUsados [{ id, tema, perguntaPrincipal }]`, `perguntaReescrita`, `transbordo`, `alerta`, `custo { mensagensBot, llmUsd }`, `llmUsada`, `limiteExcedido` | `sessionId`, `replies`, `layer`, `trace [{ layer, name, outcome }]`, `sessionState`, `confidence`, `usedItems [{ id, topicId, topicName, mainQuestion }]`, `rewrittenQuestion`, `handoff`, `alert`, `cost { botMessages, llmUsd }`, `llmUsed`, `rateLimitExceeded` |
| `POST /chat` (resposta, `llm`) | `modo`, `modelo`, `tokensEntrada`, `tokensSaida`, `tokensCacheLeitura`, `tokensCacheEscrita`, `chamadas [{ tipo, custoUsd }]` | `mode`, `model`, `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `calls [{ type, costUsd }]` |
| `POST /chat/human-agent` | entrada `sessaoId`, `acao`, `mensagem`; resposta `sessaoId`, `estadoSessao`, `mensagem { autor, texto, horario }` | entrada `sessionId`, `action`, `message`; resposta `sessionId`, `sessionState`, `message { author, text, timestamp }` |
| `POST /chat/unlock` | entrada `perfilId`; resposta `perfilId`, `estavaBloqueado` | `employeeId`; `employeeId`, `wasLocked` |
| `POST /chat/reset` | entrada `sessaoId`; resposta `apagada` | `sessionId`; `deleted` |
| `GET /health` | `servico`, `versao`, `modelo`, `gastoHojeUsd`, `orcamentoDiarioUsd`, `horario` | `service`, `version`, `model`, `spentTodayUsd`, `dailyBudgetUsd`, `timestamp` (`status` e `llm` ficam) |
| `GET /alerts` | `perfilId`, `tipo`, `trecho`, `horario` | `employeeId`, `type`, `excerpt`, `timestamp` |
| `GET /gaps` | `perfilId`, `pergunta`, `horario` | `employeeId`, `question`, `timestamp` |
| `GET /employees`, `/topics`, `/knowledge-base` | os campos dos JSON; `{ itens, temas }` | os campos dos JSON; `{ items, topics }` |
| erros | `{ erro }` | `{ code, message }` |

Em `usedItems`, o chat devolve o id e o nome do tema (`topicId` e `topicName`). Os itens de `/knowledge-base` trazem só o `topicId`: a mesma resposta já traz a lista de temas.

## Códigos de erro

O `message` é o texto em português de hoje.

| Código | HTTP | Quando |
|---|---|---|
| `ROUTE_NOT_FOUND` | 404 | rota inexistente |
| `EMPLOYEE_NOT_FOUND` | 404 | colaborador inexistente (chat, desbloqueio, base) |
| `SESSION_NOT_FOUND` | 404 | sessão inexistente (atendente) |
| `SESSION_NOT_WITH_HUMAN_AGENT` | 409 | a sessão não está com o atendente |
| `INVALID_REQUEST` | 400 | corpo fora do formato (validação) |
| `BODY_TOO_LARGE` | 413 | corpo acima de 10 KB |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | corpo que não é JSON |
| `EMPTY_BODY` | 400 | corpo JSON vazio |
| `INVALID_JSON` | 400 | JSON inválido |
| `INTERNAL_ERROR` | 500 | erro não tratado |

## Saída do Claude (camada 7)

| Português | Código | Observação |
|---|---|---|
| ferramenta `responder` | `answer` | |
| `resposta`, `tema`, `confianca`, `itensUsados` | `answer`, `topic`, `confidence`, `usedItemIds` | as descrições do esquema continuam em português |
| `PROMPT_SISTEMA`, `PROMPT_REESCRITA`, `PROMPT_RESUMO` | `SYSTEM_PROMPT`, `REWRITE_PROMPT`, `SUMMARY_PROMPT` | o texto continua em português e cita os nomes em inglês |

## Log

| Português | Código |
|---|---|
| campos da linha do chat: `perfilId`, `camada`, `modoLlm`, `tokensEntrada`, `tokensSaida`, `tokensCacheLeitura`, `tokensCacheEscrita`, `chamadas`, `custoUsd`, `duracaoMs`, `limiteExcedido` | `employeeId`, `layer`, `llmMode`, `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `calls`, `costUsd`, `durationMs`, `rateLimitExceeded` |
| campos da subida: `porta`, `modelo`, `orcamentoDiarioUsd`, `itensNaBase`, `perfis` | `port`, `model`, `dailyBudgetUsd`, `knowledgeBaseItems`, `employees` |
| mensagens ("mensagem do chat", "API pronta", avisos da camada 7 e do estado) | em inglês ("chat message", "API ready"...) |

## Variáveis de ambiente

Ficam: `PORT`, `HOST`, `CORS_ORIGIN`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `LLM_MAX_TOKENS`, `LLM_TIMEOUT_MS`, `RETRIEVER`, `DATABASE_URL`, `KNOWLEDGE_SOURCE`, `KNOWLEDGE_COPY_MAX_AGE_HOURS`, `VERIFICATION_TTL_MINUTES`, `RETENTION_*`, `RM_*`, `IDENTITY_SECRET`, `NODE_ENV`. Os nomes antigos ficam listados num só lugar (`src/legacy-env.ts`), que avisa no log da subida quando o ambiente ainda usa um deles.

| Português | Código |
|---|---|
| `LIMIAR_APROVADA`, `LIMIAR_GERADA` | `APPROVED_THRESHOLD`, `GENERATED_THRESHOLD` |
| `LIMIAR_APROVADA_EMB`, `LIMIAR_GERADA_EMB` | `APPROVED_THRESHOLD_EMB`, `GENERATED_THRESHOLD_EMB` |
| `EMBEDDINGS_MODELO` | `EMBEDDINGS_MODEL` |
| `MARGEM_TRECHOS`, `MAX_TRECHOS` | `SNIPPET_MARGIN`, `MAX_SNIPPETS` |
| `BLOQUEIO_MINUTOS` | `LOCKOUT_MINUTES` |
| `LIMITE_POR_MINUTO` | `MESSAGES_PER_MINUTE` |
| `ESTADO_ARQUIVO` | `STATE_FILE` (padrão `./runtime-data/state.json`) |
| `LLM_LIMITE_POR_MINUTO` | `LLM_CALLS_PER_MINUTE` |
| `LLM_ORCAMENTO_DIARIO_USD` | `LLM_DAILY_BUDGET_USD` |
| `LLM_PRECO_ENTRADA_USD_MTOK`, `LLM_PRECO_SAIDA_USD_MTOK` | `LLM_PRICE_INPUT_USD_MTOK`, `LLM_PRICE_OUTPUT_USD_MTOK` |
| `LLM_PRECO_CACHE_LEITURA_USD_MTOK`, `LLM_PRECO_CACHE_ESCRITA_USD_MTOK` | `LLM_PRICE_CACHE_READ_USD_MTOK`, `LLM_PRICE_CACHE_WRITE_USD_MTOK` |
| valor `RETRIEVER=hibrido` | `RETRIEVER=hybrid` |

O valor `hibrido` de `RETRIEVER` passa a ser `hybrid`. Na etapa das variáveis, o `env.ts` aceita `hibrido` como sinônimo e avisa no log da subida, como faz com os nomes antigos.

## Scripts do `package.json`

| Português | Código |
|---|---|
| `teste:claude` | `test:claude` |
| `test:rotas` | `test:routes` |
| `test:cobertura` | `test:coverage` |
| `avaliar:busca` | `eval:search` |
| `avaliar:ponta-a-ponta` | `eval:e2e` |

Ficam: `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `test:rag`, `eval:search-reference`, `knowledge:load`, `knowledge:check`, `knowledge:compare`, `rm:check`.

## Pastas e arquivos

| Português | Código |
|---|---|
| `src/esteira/` | `src/pipeline/` (`pipeline.ts` mantém o nome: `src/pipeline/pipeline.ts`) |
| `src/esteira/camadas/camada1-controle.ts` ... `camada8-sem-certeza.ts` | `src/pipeline/layers/layer1-control.ts`, `layer2-identification.ts`, `layer3-human-agent.ts`, `layer4-commands.ts`, `layer5-safety.ts`, `layer6-approved.ts`, `layer7-generated.ts`, `layer8-uncertain.ts` |
| `busca`, `contexto`, `controle-perfil`, `conversa`, `gerador`, `gerador-claude` | `search`, `context`, `employee-control`, `conversation`, `generator`, `claude-generator` |
| `listas-seguranca`, `mensagens`, `normalizar`, `orcamento`, `prompt-sistema`, `registros`, `sessoes` | `safety-lists`, `messages`, `normalize`, `budget`, `system-prompt`, `records`, `sessions` |
| `src/dominio/tipos.ts`, `filtro.ts` | `src/domain/types.ts`, `audience-filter.ts` |
| `src/data/carregar.ts` | `src/data/loader.ts` |
| `src/data/perfis.json`, `temas.json` | `src/data/employees.json`, `topics.json` (`base.json` fica) |
| `src/armazenamento/armazenamento.ts`, `arquivo.ts`, `memoria.ts`, `estado-runtime.ts` | `src/storage/storage.ts`, `file-storage.ts`, `memory-storage.ts`, `runtime-state.ts` |
| `src/seguranca/mascarar.ts` | `src/security/mask.ts` |
| `src/rag/buscador.ts`, `indice.ts`, `memoria.ts`, `reescrita.ts` | `src/rag/retriever.ts`, `search-index.ts`, `memory.ts`, `rewrite.ts` (`embeddings.ts` fica) |
| `src/erros.ts` | `src/errors.ts` |
| `src/routes/base.ts` | `src/routes/knowledge-base.ts` (colaboradores, temas e base num só arquivo, por enquanto) |
| `src/scripts/avaliar-busca.ts`, `avaliar-ponta-a-ponta.ts`, `teste-claude.ts` | `eval-search.ts`, `eval-e2e.ts`, `claude-smoke-test.ts` |
| `test/rotas/`, `test/avaliacao/`, `test/helpers/chat-falso.ts` | `test/routes/`, `test/evaluation/`, `test/helpers/fake-chat.ts` |
| testes: `armazenamento`, `buscador`, `camada6-logs`, `carregar`, `filtro`, `gerador-claude`, `hibrido`, `mascarar`, `memoria`, `robustez`, `rag/buscador-embeddings` | `storage`, `retriever`, `layer6-logs`, `loader`, `audience-filter`, `claude-generator`, `hybrid`, `mask`, `memory`, `robustness`, `rag/embeddings-retriever` |
| testes de rota: `alertas-lacunas`, `chat-atendente`, `chat-bloqueio`, `chat-desbloquear`, `chat-esteira`, `chat-reiniciar`, `chat-sensivel`, `chat-teste-manual`, `nao-encontrada`, `perfis`, `temas` | `alerts-gaps`, `chat-human-agent`, `chat-lockout`, `chat-unlock`, `chat-pipeline`, `chat-reset`, `chat-sensitive`, `chat-manual-test`, `not-found`, `employees`, `topics` (`base`, `chat`, `chat-claude`, `health` ficam) |
| `dados-runtime/` | `runtime-data/` |
| `docs/avaliacao/`, `docs/qualidade/` | ficam: é documentação |

## Principais tipos e funções

Lista não exaustiva; os demais nomes seguem as tabelas de termos.

| Português | Código |
|---|---|
| `processarMensagem`, `rodarCamadas` | `processMessage`, `runLayers` |
| `SaidaChat`, `Contexto`, `Resultado`, `Camada`, `PassoTrilha` | `ChatOutput`, `Context`, `LayerResult`, `Layer`, `TraceStep` |
| `Sessao`, `EstadoSessao`, `Troca` | `Session`, `SessionState`, `Turn` |
| `Perfil`, `PerfilCadastrado`, `PerfilNaoCadastrado` | `Employee`, `RegisteredEmployee`, `UnregisteredEmployee` |
| `ItemBase`, `ItemPublico`, `Tema`, `Publico` | `KnowledgeItem`, `PublicKnowledgeItem`, `Topic`, `Audience` |
| `GeradorResposta`, `GeradorClaude`, `GeradorRoteirizado` | `AnswerGenerator`, `ClaudeGenerator`, `ScriptedGenerator` |
| `OrcamentoDiario` | `DailyBudget` |
| `Buscador`, `BuscadorTfidf`, `BuscadorEmbeddings`, `BuscadorHibrido` | `Retriever`, `TfidfRetriever`, `EmbeddingsRetriever`, `HybridRetriever` |
| `MemoriaConversa` | `ConversationMemory` |
| `ArmazenamentoEstado`, `ArmazenamentoArquivo`, `ArmazenamentoMemoria`, `EstadoRuntime` | `StateStorage`, `FileStateStorage`, `MemoryStateStorage`, `RuntimeState` |
| `ErroHttp` | `HttpError` |
| `mensagens` | `messages` (o conteúdo continua em português) |
| `saidaFerramenta` | `answerToolSchema` |
| `mascararDadosPessoais` | `maskPersonalData` |
| `registrarAlerta`, `registrarLacuna` | `recordAlert`, `recordGap` |
| `camposDoLog` | `logFields` |
| `MENSAGEM_OMITIDA` | `OMITTED_MESSAGE` |
