-- Base de conhecimento com versões, ainda sem uso no atendimento. A carga é um comando separado (docs/publicacao.md)

-- CreateEnum
CREATE TYPE "knowledge_version_status" AS ENUM ('draft', 'approved', 'inactive');

-- CreateEnum
CREATE TYPE "knowledge_source" AS ENUM ('base_json', 'manual');

-- CreateTable
CREATE TABLE "knowledge_items" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_items_pkey" PRIMARY KEY ("id")
);

-- As travas CHECK não têm equivalente no schema.prisma
CREATE TABLE "knowledge_item_versions" (
    "id" UUID NOT NULL,
    "item_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "knowledge_version_status" NOT NULL,
    "source" "knowledge_source" NOT NULL,
    "content_hash" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "main_question" TEXT NOT NULL,
    "approved_answer" TEXT NOT NULL,
    "audience" JSONB NOT NULL,
    "sensitive" BOOLEAN NOT NULL,
    "internal_note" TEXT,
    "review_owner" TEXT NOT NULL,
    "reviewed_on" DATE NOT NULL,
    "approved_by" TEXT,
    "approved_at" TIMESTAMPTZ(3),
    "valid_until" DATE,
    "inactivated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_item_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "knowledge_item_versions_version_check" CHECK ("version" > 0),
    CONSTRAINT "knowledge_item_versions_content_hash_check" CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "knowledge_item_versions_audience_check" CHECK (jsonb_typeof("audience") = 'object'),
    -- Nenhuma aprovada sem responsável e data
    CONSTRAINT "knowledge_item_versions_approval_check"
        CHECK ("status" <> 'approved' OR ("approved_at" IS NOT NULL AND "approved_by" IS NOT NULL AND btrim("approved_by") <> '')),
    CONSTRAINT "knowledge_item_versions_inactivated_at_check"
        CHECK (("status" = 'inactive') = ("inactivated_at" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "knowledge_variations" (
    "version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "knowledge_variations_pkey" PRIMARY KEY ("version_id", "position")
);

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_item_versions_item_id_version_key" ON "knowledge_item_versions"("item_id", "version");

-- Uma só versão aprovada por item
CREATE UNIQUE INDEX "knowledge_item_versions_one_approved_key" ON "knowledge_item_versions"("item_id") WHERE "status" = 'approved';

-- AddForeignKey
ALTER TABLE "knowledge_item_versions" ADD CONSTRAINT "knowledge_item_versions_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "knowledge_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "knowledge_variations" ADD CONSTRAINT "knowledge_variations_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "knowledge_item_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Versão aprovada não é editada nem apagada: só pode passar a inativa, sem mudar mais nada. A inativa não muda
CREATE FUNCTION "protect_knowledge_version"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'draft' THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = 'approved' AND NEW.status = 'inactive'
            AND (to_jsonb(NEW) - ARRAY['status', 'inactivated_at']) = (to_jsonb(OLD) - ARRAY['status', 'inactivated_at']) THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'version % of knowledge item % is % and cannot be changed', OLD.version, OLD.item_id, OLD.status
        USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "knowledge_item_versions_protect"
    BEFORE UPDATE OR DELETE ON "knowledge_item_versions"
    FOR EACH ROW EXECUTE FUNCTION "protect_knowledge_version"();

-- As variações fazem parte da versão: só mudam enquanto ela é rascunho. O FOR SHARE impede a aprovação no meio da mudança
CREATE FUNCTION "protect_knowledge_variation"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    parent_status public.knowledge_version_status;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        -- Sem linha: o rascunho está sendo apagado, com as variações dele
        SELECT status INTO parent_status FROM public.knowledge_item_versions WHERE id = OLD.version_id FOR SHARE;
        IF parent_status <> 'draft' THEN
            RAISE EXCEPTION 'variations of % knowledge versions cannot be changed', parent_status
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    SELECT status INTO parent_status FROM public.knowledge_item_versions WHERE id = NEW.version_id FOR SHARE;
    IF parent_status <> 'draft' THEN
        RAISE EXCEPTION 'variations of % knowledge versions cannot be changed', parent_status
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "knowledge_variations_protect"
    BEFORE INSERT OR UPDATE OR DELETE ON "knowledge_variations"
    FOR EACH ROW EXECUTE FUNCTION "protect_knowledge_variation"();
