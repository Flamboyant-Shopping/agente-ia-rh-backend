-- Lacunas, alertas, tentativas de identificação e gasto com o Claude

-- CreateEnum
CREATE TYPE "alert_type" AS ENUM ('verification', 'misconduct', 'bypass');

-- CreateEnum
CREATE TYPE "llm_call_kind" AS ENUM ('rewrite', 'summary', 'answer');

-- CreateTable
CREATE TABLE "gaps" (
    "id" UUID NOT NULL,
    "conversation_id" UUID,
    "employee_id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gaps_pkey" PRIMARY KEY ("id")
);

-- Sem o texto: o trecho vem da mensagem ligada, já mascarada
CREATE TABLE "alerts" (
    "id" UUID NOT NULL,
    "conversation_id" UUID,
    "message_id" UUID,
    "employee_id" TEXT NOT NULL,
    "type" "alert_type" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- Situação atual de cada colaborador
CREATE TABLE "identification_attempts" (
    "employee_id" TEXT NOT NULL,
    "failed_attempts" SMALLINT NOT NULL,
    "locked_until" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "identification_attempts_pkey" PRIMARY KEY ("employee_id")
);

-- Uma linha por chamada com custo; "day" é o dia em Brasília
CREATE TABLE "llm_usage" (
    "id" UUID NOT NULL,
    "conversation_id" UUID,
    "kind" "llm_call_kind" NOT NULL,
    "model" TEXT NOT NULL,
    "cost_usd" DECIMAL(14,8) NOT NULL,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("id")
);

-- Listas mais recentes e futura exclusão por data
CREATE INDEX "gaps_created_at_idx" ON "gaps"("created_at");
CREATE INDEX "alerts_created_at_idx" ON "alerts"("created_at");
CREATE INDEX "identification_attempts_updated_at_idx" ON "identification_attempts"("updated_at");
CREATE INDEX "llm_usage_created_at_idx" ON "llm_usage"("created_at");

-- Soma do gasto do dia
CREATE INDEX "llm_usage_day_idx" ON "llm_usage"("day");

-- Ligações: sem estes índices, excluir uma conversa ou mensagem leria a tabela inteira
CREATE INDEX "gaps_conversation_id_idx" ON "gaps"("conversation_id");
CREATE INDEX "alerts_conversation_id_idx" ON "alerts"("conversation_id");
CREATE INDEX "alerts_message_id_idx" ON "alerts"("message_id");
CREATE INDEX "llm_usage_conversation_id_idx" ON "llm_usage"("conversation_id");

-- AddForeignKey: excluir a conversa ou a mensagem mantém o registro, sem a ligação
ALTER TABLE "gaps" ADD CONSTRAINT "gaps_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
