-- Inativação com um limite da busca descumprido ou, na emergência, sem a prévia. Cada motivo tem a própria coluna, separada
-- do motivo da aprovação, que não pode mudar.
-- Só acrescenta: as versões que já existem continuam válidas, com as colunas novas vazias

-- AlterTable. As travas CHECK não têm equivalente no schema.prisma
ALTER TABLE "knowledge_item_versions"
    ADD COLUMN "inactivation_override_reason" TEXT,
    ADD COLUMN "preview_skip_reason" TEXT,
    -- Só existem junto com o nome de quem inativou
    ADD CONSTRAINT "knowledge_item_versions_inactivation_override_check"
        CHECK ("inactivation_override_reason" IS NULL
            OR ("inactivated_by" IS NOT NULL AND btrim("inactivation_override_reason") <> '')),
    ADD CONSTRAINT "knowledge_item_versions_preview_skip_check"
        CHECK ("preview_skip_reason" IS NULL
            OR ("inactivated_by" IS NOT NULL AND btrim("preview_skip_reason") <> '')),
    -- Sem a prévia, ninguém sabe se um limite foi descumprido: os dois motivos nunca vêm juntos
    ADD CONSTRAINT "knowledge_item_versions_inactivation_mode_check"
        CHECK ("inactivation_override_reason" IS NULL OR "preview_skip_reason" IS NULL);

-- A mesma trava da migration knowledge_approval, com uma mudança: a inativação também pode registrar esses motivos
CREATE OR REPLACE FUNCTION "protect_knowledge_version"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    inactivation_columns CONSTANT text[] := ARRAY['status', 'inactivated_at', 'inactivated_by', 'inactivation_reason',
        'inactivation_override_reason', 'preview_skip_reason'];
BEGIN
    IF OLD.status = 'draft' THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        IF NEW.status = 'approved' AND NEW.source = 'manual' AND NEW.written_by IS NULL THEN
            RAISE EXCEPTION 'version % of knowledge item % cannot be approved without its author', OLD.version, OLD.item_id
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = 'approved' AND NEW.status = 'inactive'
            AND (to_jsonb(NEW) - inactivation_columns) = (to_jsonb(OLD) - inactivation_columns) THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'version % of knowledge item % is % and cannot be changed', OLD.version, OLD.item_id, OLD.status
        USING ERRCODE = 'check_violation';
END;
$$;
