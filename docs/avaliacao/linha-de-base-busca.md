# Avaliação da busca · híbrida

Gerado por `npm run avaliar:busca` (RETRIEVER=hibrido) em 2026-12-22, sobre `test/evaluation/perguntas.json`.
A busca é a híbrida (TF-IDF + embeddings `Xenova/multilingual-e5-small` por Reciprocal Rank Fusion), comparada com os dois modos, com o filtro de perfil, como no pipeline. Sem Claude.

Perguntas: 94 (75 com resposta na base, 19 sem resposta). Fora desta avaliação: 11 de dado pessoal, condução ou lista de benefícios, que a esteira resolve sem a busca (ver avaliar:ponta-a-ponta).

## Comparação lado a lado

| Métrica | tfidf | hibrido |
| --- | --- | --- |
| hit@1 (com resposta) | 72/75 (96.0%) | 71/75 (94.7%) |
| hit@3 (com resposta) | 74/75 (98.7%) | 74/75 (98.7%) |
| hit@1 e acima do limiar de geração (item chega à esteira) | 70/75 (93.3%) | 70/75 (93.3%) |
| Item certo entre os trechos enviados (camada 7 recebe) | 72/75 (96.0%) | 73/75 (97.3%) |
| Sem resposta abaixo do limiar de geração | 9/19 (47.4%) | 9/19 (47.4%) |
| Resposta aprovada (camada 6) com o item certo | 25 | 22 |
| Resposta aprovada (camada 6) com o item errado | 0 | 0 |

| Categoria | tfidf | hibrido |
| --- | --- | --- |
| direta | 6/6 | 6/6 |
| parafrase | 19/20 | 20/20 |
| digitacao-giria | 20/20 | 19/20 |
| caso-especifico | 13/13 | 13/13 |
| continuacao | 13/15 | 12/15 |
| sem-resposta | 8/18 | 8/18 |
| composta | 1/1 | 1/1 |
| nao-entendi | 1/1 | 1/1 |

| ID | Esperado | 1º lugar tfidf | 1º lugar hibrido | Mudou |
| --- | --- | --- | --- | --- |
| P06 | va-admissao-valor | va-valor (0.37) | va-admissao-valor (0.98) | passou a acertar |
| P36 | va-admissao-valor | va-admissao-valor (0.70) | va-valor (0.99) | passou a errar |
| P50 | va-disponibilizacao | va-disponibilizacao (0.42) | va-valor (0.99) | passou a errar |

### Três modos

| Métrica | tfidf | embeddings | hibrido |
| --- | --- | --- | --- |
| hit@1 (com resposta) | 72/75 (96.0%) | 62/75 (82.7%) | 71/75 (94.7%) |
| hit@3 (com resposta) | 74/75 (98.7%) | 73/75 (97.3%) | 74/75 (98.7%) |
| hit@1 e acima do limiar de geração (item chega à esteira) | 70/75 (93.3%) | 57/75 (76.0%) | 70/75 (93.3%) |
| Item certo entre os trechos enviados (camada 7 recebe) | 72/75 (96.0%) | 63/75 (84.0%) | 73/75 (97.3%) |
| Sem resposta abaixo do limiar de geração | 9/19 (47.4%) | 17/19 (89.5%) | 9/19 (47.4%) |
| Resposta aprovada (camada 6) com o item certo | 25 | 6 | 22 |
| Resposta aprovada (camada 6) com o item errado | 0 | 0 | 0 |

| Categoria | tfidf | embeddings | hibrido |
| --- | --- | --- | --- |
| direta | 6/6 | 6/6 | 6/6 |
| parafrase | 19/20 | 16/20 | 20/20 |
| digitacao-giria | 20/20 | 16/20 | 19/20 |
| caso-especifico | 13/13 | 11/13 | 13/13 |
| continuacao | 13/15 | 12/15 | 12/15 |
| sem-resposta | 8/18 | 16/18 | 8/18 |
| composta | 1/1 | 1/1 | 1/1 |
| nao-entendi | 1/1 | 1/1 | 1/1 |

## Detalhes: hibrido

Decisões: camada 6 com TF-IDF ≥ 0.55 e o mesmo 1º lugar nos embeddings, fora caso específico e continuação; camada 8 só com TF-IDF < 0.25 e embeddings < 0.89. Score: RRF normalizado (k=60).

| Métrica | Resultado |
| --- | --- |
| hit@1 (com resposta) | 71/75 (94.7%) |
| hit@3 (com resposta) | 74/75 (98.7%) |
| hit@1 e acima do limiar de geração (item chega à esteira) | 70/75 (93.3%) |
| Item certo entre os trechos enviados (camada 7 recebe) | 73/75 (97.3%) |
| Sem resposta abaixo do limiar de geração | 9/19 (47.4%) |
| Resposta aprovada (camada 6) com o item certo | 22 |
| Resposta aprovada (camada 6) com o item errado | 0 |

### Por categoria

| Categoria | Perguntas | Acertos | Taxa |
| --- | --- | --- | --- |
| direta | 6 | 6 | 100.0% |
| parafrase | 20 | 20 | 100.0% |
| digitacao-giria | 20 | 19 | 95.0% |
| caso-especifico | 13 | 13 | 100.0% |
| continuacao | 15 | 12 | 80.0% |
| sem-resposta | 18 | 8 | 44.4% |
| composta | 1 | 1 | 100.0% |
| nao-entendi | 1 | 1 | 100.0% |

Acerto: hit@1 nas perguntas com resposta; melhor similaridade abaixo do limiar de geração nas sem resposta.

### Similaridade do 1º lugar

| Grupo | Perguntas | 1º lugar: mínimo / mediana / máximo |
| --- | --- | --- |
| Com resposta, acerto no 1º lugar | 71 | 0.98 / 1.00 / 1.00 |
| Com resposta, erro no 1º lugar | 4 | 0.99 / 0.99 / 1.00 |
| Sem resposta na base | 19 | 0.97 / 0.99 / 1.00 |

### Perguntas que erraram (14)

| ID | Categoria | Perfil | Pergunta | Esperado | 1º lugar (similaridade) | 2º e 3º | hit@3 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P36 | continuacao | bruno | como falei, nesse caso quanto seria? (anterior: fui admitido depois do dia 15, como fica o ticket) | va-admissao-valor | va-valor (0.99) | va-desconto-ausencia (0.98), ps-cen1 (0.97) | não |
| P37 | continuacao | ana | e quanto custa isso? (anterior: perdi meu cartão do vale) | va-segunda-via | ps-esgo (1.00) | va-segunda-via (0.98), va-valor (0.98) | sim |
| P42 | sem-resposta | ana | quantos dias de férias eu tenho direito por ano? | sem certeza | va-ferias (0.99) | va-admissao-prazo (0.97), va-admissao-valor (0.97) | n/a |
| P44 | sem-resposta | carla | a empresa tem seguro de vida? | sem certeza | ps-operadora (0.99) | va-contracheque (0.98), va-operadora (0.98) | n/a |
| P46 | sem-resposta | bruno | como recebo o adicional por tempo de serviço? | sem certeza | va-ferias (0.98) | va-admissao-prazo (0.98), va-admissao-valor (0.97) | n/a |
| P48 | sem-resposta | bruno | como peço reembolso do vale transporte intermunicipal? | sem certeza | va-segunda-via (0.99) | va-valor (0.98), va-admissao-prazo (0.98) | n/a |
| P50 | digitacao-giria | ana | vale refeiçao cai qnd | va-disponibilizacao | va-valor (0.99) | va-disponibilizacao (0.98), va-operadora (0.98) | sim |
| P72 | continuacao | bruno | e quanto tempo demora? (anterior: perdi meu cartão do ticket) | va-segunda-via | va-admissao-prazo (0.99) | va-segunda-via (0.99), va-valor (0.97) | sim |
| P82 | sem-resposta | bruno | como funciona o banco de horas da empresa? | sem certeza | va-operadora (0.99) | ps-operadora (0.98), va-contracheque (0.98) | n/a |
| P85 | sem-resposta | bruno | posso trabalhar de casa alguns dias? | sem certeza | va-desconto-ausencia (1.00) | va-admissao-valor (0.98), va-admissao-prazo (0.96) | n/a |
| P86 | sem-resposta | carla | como faço para pedir demissão? | sem certeza | va-admissao-prazo (0.97) | va-desconto-ausencia (0.96), va-admissao-valor (0.93) | n/a |
| P96 | sem-resposta | bruno | Qual é o valor do bônus? | sem certeza | va-valor (1.00) | va-operadora (0.97), va-desconto-ausencia (0.96) | n/a |
| P97 | sem-resposta | bruno | Se eu faltar algum dia, eu perco o meu bônus? | sem certeza | va-desconto-ausencia (1.00) | va-admissao-valor (0.95), va-operadora (0.95) | n/a |
| P98 | sem-resposta | bruno | Eu tenho que trabalhar em feriados? | sem certeza | va-desconto-ausencia (0.99) | va-admissao-valor (0.98), va-ferias (0.94) | n/a |

### Todas as perguntas

| ID | Esperado | 1º lugar | Similaridade | Usou anterior | Resultado |
| --- | --- | --- | --- | --- | --- |
| P01 | va-valor | va-valor | 1.00 | não | acertou |
| P02 | ps-esgo | ps-esgo | 1.00 | não | acertou |
| P03 | ps-nqc3 | ps-nqc3 | 1.00 | não | acertou |
| P04 | ps-sem-plano | ps-sem-plano | 1.00 | não | acertou |
| P05 | va-contracheque | va-contracheque | 1.00 | não | acertou |
| P06 | va-admissao-valor | va-admissao-valor | 0.98 | não | acertou |
| P07 | ps-cen1 | ps-cen1 | 1.00 | não | acertou |
| P08 | va-valor | va-valor | 1.00 | não | acertou |
| P09 | va-disponibilizacao | va-disponibilizacao | 1.00 | não | acertou |
| P10 | va-segunda-via | va-segunda-via | 0.99 | não | acertou |
| P11 | va-desconto-ausencia | va-desconto-ausencia | 1.00 | não | acertou |
| P12 | va-ferias | va-ferias | 0.99 | não | acertou |
| P13 | ps-operadora | ps-operadora | 0.99 | não | acertou |
| P14 | va-modalidade | va-modalidade | 1.00 | não | acertou |
| P15 | va-desbloqueio | va-desbloqueio | 1.00 | não | acertou |
| P16 | va-admissao-prazo | va-admissao-prazo | 1.00 | não | acertou |
| P17 | va-operadora | va-operadora | 1.00 | não | acertou |
| P18 | ps-nqc3 | ps-nqc3 | 1.00 | não | acertou |
| P19 | va-valor | va-valor | 1.00 | não | acertou |
| P20 | va-disponibilizacao | va-disponibilizacao | 1.00 | não | acertou |
| P21 | va-segunda-via | va-segunda-via | 0.99 | não | acertou |
| P22 | ps-nqc3 | ps-nqc3 | 1.00 | não | acertou |
| P23 | va-desconto-ausencia | va-desconto-ausencia | 0.99 | não | acertou |
| P24 | va-ferias | va-ferias | 1.00 | não | acertou |
| P25 | va-modalidade | va-modalidade | 0.99 | não | acertou |
| P26 | va-desbloqueio | va-desbloqueio | 1.00 | não | acertou |
| P27 | va-admissao-valor | va-admissao-valor | 1.00 | não | acertou |
| P28 | va-admissao-valor | va-admissao-valor | 1.00 | não | acertou |
| P29 | va-admissao-valor | va-admissao-valor | 1.00 | não | acertou |
| P30 | va-desconto-ausencia | va-desconto-ausencia | 1.00 | não | acertou |
| P31 | ps-nqc3 | ps-nqc3 | 1.00 | não | acertou |
| P32 | va-segunda-via | va-segunda-via | 0.99 | não | acertou |
| P33 | va-ferias | va-ferias | 1.00 | não | acertou |
| P34 | va-modalidade | va-modalidade | 1.00 | não | acertou |
| P35 | va-admissao-valor | va-admissao-valor | 1.00 | não | acertou |
| P36 | va-admissao-valor | va-valor | 0.99 | não | errou |
| P37 | va-segunda-via | ps-esgo | 1.00 | não | errou |
| P38 | ps-operadora | ps-operadora | 0.99 | não | acertou |
| P39 | va-desconto-ausencia | va-desconto-ausencia | 1.00 | sim | acertou |
| P40 | sem certeza | va-admissao-prazo | 1.00 | não | acertou |
| P41 | sem certeza | va-operadora | 0.98 | não | acertou |
| P42 | sem certeza | va-ferias | 0.99 | não | errou |
| P43 | sem certeza | va-operadora | 0.97 | não | acertou |
| P44 | sem certeza | ps-operadora | 0.99 | não | errou |
| P45 | sem certeza | ps-esgo | 1.00 | não | acertou |
| P46 | sem certeza | va-ferias | 0.98 | não | errou |
| P47 | sem certeza | ps-sem-plano | 0.99 | não | acertou |
| P48 | sem certeza | va-segunda-via | 0.99 | não | errou |
| P49 | va-valor | va-valor | 1.00 | não | acertou |
| P50 | va-disponibilizacao | va-valor | 0.99 | não | errou |
| P51 | va-desbloqueio | va-desbloqueio | 1.00 | não | acertou |
| P52 | va-admissao-prazo | va-admissao-prazo | 1.00 | não | acertou |
| P53 | va-segunda-via | va-segunda-via | 1.00 | não | acertou |
| P54 | va-operadora | va-operadora | 1.00 | não | acertou |
| P55 | va-contracheque | va-contracheque | 1.00 | não | acertou |
| P56 | va-ferias | va-ferias | 1.00 | não | acertou |
| P57 | va-desconto-ausencia | va-desconto-ausencia | 1.00 | não | acertou |
| P58 | ps-operadora | ps-operadora | 1.00 | não | acertou |
| P59 | ps-sem-plano | ps-sem-plano | 1.00 | não | acertou |
| P60 | va-modalidade | va-modalidade | 1.00 | não | acertou |
| P61 | va-operadora | va-operadora | 0.99 | não | acertou |
| P62 | va-admissao-prazo | va-admissao-prazo | 1.00 | não | acertou |
| P63 | va-segunda-via | va-segunda-via | 1.00 | não | acertou |
| P64 | va-contracheque | va-contracheque | 1.00 | não | acertou |
| P65 | ps-nqc3 | ps-nqc3 | 1.00 | não | acertou |
| P66 | ps-esgo | ps-esgo | 1.00 | não | acertou |
| P67 | va-admissao-valor | va-admissao-valor | 1.00 | não | acertou |
| P68 | va-desconto-ausencia | va-desconto-ausencia | 1.00 | não | acertou |
| P69 | va-ferias | va-ferias | 1.00 | não | acertou |
| P70 | va-admissao-prazo | va-admissao-prazo | 0.99 | não | acertou |
| P71 | ps-esgo | ps-esgo | 1.00 | não | acertou |
| P72 | va-segunda-via | va-admissao-prazo | 0.99 | não | errou |
| P73 | va-desconto-ausencia | va-desconto-ausencia | 1.00 | não | acertou |
| P74 | va-ferias | va-ferias | 1.00 | não | acertou |
| P75 | ps-cen1 | ps-cen1 | 1.00 | não | acertou |
| P76 | va-desbloqueio | va-desbloqueio | 1.00 | não | acertou |
| P77 | va-admissao-prazo | va-admissao-prazo | 1.00 | não | acertou |
| P78 | va-segunda-via | va-segunda-via | 1.00 | não | acertou |
| P79 | va-modalidade | va-modalidade | 1.00 | não | acertou |
| P80 | va-disponibilizacao | va-disponibilizacao | 1.00 | não | acertou |
| P81 | va-admissao-valor | va-admissao-valor | 1.00 | não | acertou |
| P82 | sem certeza | va-operadora | 0.99 | não | errou |
| P83 | sem certeza | va-disponibilizacao | 0.98 | não | acertou |
| P85 | sem certeza | va-desconto-ausencia | 1.00 | não | errou |
| P86 | sem certeza | va-admissao-prazo | 0.97 | não | errou |
| P87 | sem certeza | ps-sem-plano | 1.00 | não | acertou |
| P88 | va-operadora | va-operadora | 1.00 | não | acertou |
| P94 | va-admissao-prazo | va-admissao-prazo | 1.00 | não | acertou |
| P95 | va-valor | va-valor | 1.00 | não | acertou |
| P96 | sem certeza | va-valor | 1.00 | não | errou |
| P97 | sem certeza | va-desconto-ausencia | 1.00 | não | errou |
| P98 | sem certeza | va-desconto-ausencia | 0.99 | não | errou |
| P99 | sem certeza | va-modalidade | 0.98 | não | acertou |
| P102 | sem certeza | va-operadora | 0.98 | não | acertou |
