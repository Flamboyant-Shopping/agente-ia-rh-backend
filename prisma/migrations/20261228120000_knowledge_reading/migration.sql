-- Leitura da base pela API (KNOWLEDGE_SOURCE=database): ordem dos itens e vetores já calculados

-- A busca desempata pela ordem dos itens, e as tabelas não a guardavam: a carga gravou todos com o mesmo created_at
ALTER TABLE "knowledge_items" ADD COLUMN "position" INTEGER;

-- Itens já gravados: a ordem do base.json desta versão
UPDATE "knowledge_items" AS item
SET "position" = initial."position"
FROM (VALUES
    ('va-operadora', 0),
    ('va-modalidade', 1),
    ('va-valor', 2),
    ('va-disponibilizacao', 3),
    ('va-desconto-ausencia', 4),
    ('va-admissao-prazo', 5),
    ('va-admissao-valor', 6),
    ('va-segunda-via', 7),
    ('va-ferias', 8),
    ('va-contracheque', 9),
    ('va-desbloqueio', 10),
    ('ps-esgo', 11),
    ('ps-cen1', 12),
    ('ps-nqc3', 13),
    ('ps-sem-plano', 14),
    ('ps-operadora', 15)
) AS initial ("id", "position")
WHERE item."id" = initial."id";

-- Qualquer outro item vai para o fim
UPDATE "knowledge_items" AS item
SET "position" = rest."position"
FROM (
    SELECT "id", 15 + row_number() OVER (ORDER BY "created_at", "id") AS "position"
    FROM "knowledge_items"
    WHERE "position" IS NULL
) AS rest
WHERE item."id" = rest."id";

ALTER TABLE "knowledge_items" ALTER COLUMN "position" SET NOT NULL;
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_position_check" CHECK ("position" >= 0);

-- Modelo que gerou os vetores. O vetor da frase fixa mostra se os arquivos do modelo mudaram com o mesmo nome
CREATE TABLE "embedding_models" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "probe_text" TEXT NOT NULL,
    "probe_vector" vector(384) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "embedding_models_pkey" PRIMARY KEY ("id")
);

-- Um vetor por frase da versão: position 0 é a pergunta principal, e as seguintes são as variações, em ordem
CREATE TABLE "knowledge_embeddings" (
    "model_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "embedding" vector(384) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_embeddings_pkey" PRIMARY KEY ("model_id", "version_id", "position"),
    CONSTRAINT "knowledge_embeddings_position_check" CHECK ("position" >= 0)
);

-- AddForeignKey
ALTER TABLE "knowledge_embeddings" ADD CONSTRAINT "knowledge_embeddings_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "embedding_models"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_embeddings" ADD CONSTRAINT "knowledge_embeddings_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "knowledge_item_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
