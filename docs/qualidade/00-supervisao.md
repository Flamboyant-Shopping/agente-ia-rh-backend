# QA0 · Supervisão

| Campo | Valor |
| --- | --- |
| Produto | Agente de IA de Pessoas (demonstração local) |
| Empresa | Grupo Flamboyant · TI, área demandante Pessoas e Cultura Organizacional |
| Recurso em teste | Atendimento do colaborador pela esteira de 8 camadas e rotas da API |
| Referências | ISTQB (glossário e processo de teste), ISO/IEC 25010 (modelo de qualidade de produto) |
| Data | 22/10/2026 |

## 1. Fluxo

Os papéis trabalham em sequência; cada um usa a saída do anterior como base de teste.

| Ordem | Papel | Foco | Usa como base |
| --- | --- | --- | --- |
| 1 | QA1 Revisor do recurso | Teste estático | README, código e testes |
| 2 | QA2 Plano de Teste | O que e como testar | Saída do QA1 |
| 3 | QA3 Catálogo de Testes | Casos e rastreabilidade | Saída do QA2 |
| 4 | QA0 Revisão final | Consistência entre os documentos | Saídas do QA1, QA2 e QA3 |

1. **QA1** lê o README, o código (`src/`) e os testes existentes e descreve o recurso como está implementado. O que a documentação não responde vira Lacuna, não pergunta no chat.
2. **QA2** define escopo pela ISO 25010, ambiente, critérios de entrada e saída, condições de teste (CT) e riscos.
3. **QA3** transforma as condições em casos de teste (TC) atômicos, liga cada caso ao teste automatizado que o cobre e monta a matriz de rastreabilidade.
4. **QA0** revisa os três documentos e registra as inconsistências (seção 4).

## 2. Entregáveis

| Papel | Arquivo | Conteúdo obrigatório |
| --- | --- | --- |
| QA0 | [00-supervisao.md](00-supervisao.md) | Fluxo, entregáveis, critérios de pronto, revisão final |
| QA1 | [01-revisao-do-recurso.md](01-revisao-do-recurso.md) | Descrição do recurso (funcionalidade, interação, identificação, sessão, transbordo, mensagens, custos, rotas), achados, Lacunas, riscos de produto |
| QA2 | [02-plano-de-teste.md](02-plano-de-teste.md) | Contexto, Escopo, Objetivos do Teste, Ambiente de Teste, Condições de Teste, Lacunas, Riscos |
| QA3 | [03-catalogo-de-testes.md](03-catalogo-de-testes.md) | Tabela de casos (ID, resumo, descrição, CT, prioridade, etapas e resultados, tipo, referência), matriz CT × TC, condições sem caso |

## 3. Critérios de pronto (*Definition of Done*)

| Documento | Critério | Situação |
| --- | --- | --- |
| Todos | Português, terminologia ISTQB, sem travessões, sem vírgula antes de "e", vírgula depois de expressão de tempo no início da frase | Atendido (ver I-07) |
| QA1 | Cada camada e cada rota descrita a partir do código, não só do README | Atendido |
| QA1 | Pendências conhecidas com o RH listadas como Lacunas (VA proporcional, 8% a 25%, VA de estagiário, canal de dados pessoais, tom de voz, contatos, horário, retenção) | Atendido (L-01 a L-08) |
| QA1 | Riscos de produto com probabilidade, impacto e mitigação | Atendido (R-01 a R-12) |
| QA2 | Escopo e fora de escopo pelas características da ISO 25010 pedidas | Atendido |
| QA2 | Condições numeradas, agrupadas por camada e por rota, com explícitas e implícitas | Atendido (CT-01 a CT-104, implícitas com *) |
| QA3 | Todo caso aponta ao menos uma condição; todo caso automatizado aponta arquivo e nome do teste | Atendido |
| QA3 | Casos manuais para o que não é automatizável (qualidade e tom do Claude, visual do simulador, roteiro de demonstração) | Atendido (TC-041, TC-064 a TC-066) |
| QA3 | Matriz de rastreabilidade completa e lista de condições sem caso | Atendido |
| Execução | `npm test` sem falhas no commit da documentação | Atendido (162 testes no commit "Bloqueio por perfil e correções da revisão de QA") |

## 4. Revisão final e inconsistências

Situação atualizada no commit "Bloqueio por perfil e correções da revisão de QA".

| ID | Inconsistência | Documentos | Tratamento | Situação |
| --- | --- | --- | --- | --- |
| I-01 | O risco R-03 (contorno do bloqueio abrindo nova sessão) aparecia no Plano como mitigado por CT-13, CT-14 e CT-62, mas nenhuma dessas condições verificava uma nova sessão do mesmo perfil depois do bloqueio. O comportamento permitia 3 novas tentativas. | QA1 A-04 e R-03, QA2 7.1 | Bloqueio e limite por minuto passaram a valer por perfil (`controle-perfil.ts`), com `BLOQUEIO_MINUTOS` e `POST /api/chat/desbloquear`. Condições CT-101 a CT-104 e casos TC-069 a TC-072 criados. | Tratado |
| I-02 | A Usabilidade da interface está fora do escopo do Plano, mas o Catálogo tem casos do simulador (TC-064 a TC-066). | QA2 2.2, QA3 1.12 | Mantidos e identificados como "apoio à demonstração"; não avaliam usabilidade. | Aceito |
| I-03 | CT-16 não tinha caso de teste e CT-20 estava só parcialmente coberto. | QA2 5.2 e 5.3, QA3 seção 3 | Testes criados: TC-067 (histórico sem identificação, pelo fluxo real) e TC-068 (aviso no segundo transbordo). | Tratado |
| I-04 | CT-40 (item sensível) dependia de alterar uma cópia local da base, porque nenhum item real é sensível (A-03). | QA1 A-03, QA2 L-13, QA3 TC-031 | TC-031 virou automatizado: `test/rotas/chat-sensivel.test.ts` marca um item como sensível numa cópia em memória, sem alterar o `base.json`. Revisar quando o RH responder L-13. | Tratado |
| I-05 | CT-94 usa 500 ms como limite, mas não há requisito de tempo de resposta (L-10). | QA2 5.11 e 6, QA3 TC-062 | O resultado de TC-062 é informativo até L-10 ser respondida. | Aceito |
| I-06 | TC-040 e TC-041 dependem do comportamento não determinístico do Claude e de julgamento humano; não há critério de aceite (L-12). | QA2 6, QA3 1.7 | Registrar as respostas obtidas e revisar com o RH. Não bloqueiam o critério de saída até L-12 ser respondida. | Aceito |
| I-07 | Um nome de teste automatizado citado no Catálogo tinha vírgula antes de "e". O diagrama do fluxo nesta supervisão usava setas no lugar de texto. | QA0, QA3 | Teste renomeado para "pedido de atendente faz transbordo e a sessão fica com o atendente até encerrar" e referências do Catálogo atualizadas. O diagrama virou uma tabela. | Tratado |
| I-08 | A revisão apontou o README como desatualizado na tabela de Endpoints (A-01) e no Mapa da esteira (A-02). | QA1 A-01 e A-02 | A-01 era falso positivo: a tabela já listava `/api/alertas`, `/api/lacunas` e `/api/chat/atendente`. A-02 corrigido: o Mapa cita dado pessoal, continuação, fora de escopo, restrição ao `base.json` e bloqueio por perfil; a tabela ganhou `/api/chat/desbloquear`. | Tratado |
| I-09 | A Revisão (QA1) cita 10 rotas; o Plano agrupa `/api/alertas` e `/api/lacunas` num bloco único de condições. | QA1 2.8, QA2 5.10 | Sem impacto: as duas rotas têm o mesmo contrato e as mesmas condições. | Aceito |

## 5. Próximos passos

1. Levar as Lacunas L-01 a L-17 ao RH e à TI com responsável e prazo. A L-17 (mensagens que citam outra pessoa) é do jurídico e do DP. A L-15 (quem relata uma ofensa gera um alerta contra si) precisa de decisão antes do piloto. A L-16 (vale de quem entra até o dia 15) tem uma regra provisória em uso.
2. Confirmar com o RH a duração do bloqueio e quem libera no produto (L-09).
3. Executar os casos manuais nos modos roteirizado e Claude antes da próxima demonstração e registrar os resultados.
4. Atualizar este conjunto de documentos sempre que a base, a esteira ou as rotas mudarem.
