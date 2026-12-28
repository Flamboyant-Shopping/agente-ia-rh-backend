-- Rascunhos e aprovação: quem escreveu, limite da busca aceito com motivo, quem inativou e por quê.
-- Só acrescenta: as versões que já existem continuam válidas, com as colunas novas vazias

-- AlterTable. As travas CHECK não têm equivalente no schema.prisma
ALTER TABLE "knowledge_item_versions"
    ADD COLUMN "written_by" TEXT,
    ADD COLUMN "limit_override_reason" TEXT,
    ADD COLUMN "inactivated_by" TEXT,
    ADD COLUMN "inactivation_reason" TEXT,
    -- Quem escreveu não pode ser quem aprovou
    ADD CONSTRAINT "knowledge_item_versions_written_by_check"
        CHECK ("written_by" IS NULL OR (btrim("written_by") <> ''
            AND ("approved_by" IS NULL OR lower(btrim("written_by")) <> lower(btrim("approved_by"))))),
    ADD CONSTRAINT "knowledge_item_versions_limit_override_check"
        CHECK ("limit_override_reason" IS NULL OR btrim("limit_override_reason") <> ''),
    -- Vazios quando a versão foi só substituída por outra. Na inativação do item, os dois juntos
    ADD CONSTRAINT "knowledge_item_versions_inactivation_check"
        CHECK (("inactivated_by" IS NULL) = ("inactivation_reason" IS NULL)
            AND ("inactivated_by" IS NULL
                OR ("status" = 'inactive' AND btrim("inactivated_by") <> '' AND btrim("inactivation_reason") <> '')));

-- A mesma trava da migration knowledge_base, com duas mudanças: a inativação pode registrar o nome e o motivo, e uma
-- versão que não veio da carga só é aprovada com o nome de quem escreveu
CREATE OR REPLACE FUNCTION "protect_knowledge_version"() RETURNS trigger LANGUAGE plpgsql AS $$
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
            AND (to_jsonb(NEW) - ARRAY['status', 'inactivated_at', 'inactivated_by', 'inactivation_reason'])
              = (to_jsonb(OLD) - ARRAY['status', 'inactivated_at', 'inactivated_by', 'inactivation_reason']) THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'version % of knowledge item % is % and cannot be changed', OLD.version, OLD.item_id, OLD.status
        USING ERRCODE = 'check_violation';
END;
$$;
