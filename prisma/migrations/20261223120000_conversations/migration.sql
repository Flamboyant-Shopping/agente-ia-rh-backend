-- Conversas e mensagens do agente, para retomar a conversa depois de um reinício

-- CreateEnum
CREATE TYPE "conversation_channel" AS ENUM ('simulator');

-- CreateEnum
CREATE TYPE "conversation_status" AS ENUM ('bot', 'human_agent', 'closed');

-- CreateEnum
CREATE TYPE "message_author" AS ENUM ('employee', 'bot', 'human_agent');

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "employee_id" TEXT NOT NULL,
    "channel" "conversation_channel" NOT NULL,
    "status" "conversation_status" NOT NULL,
    "state" JSONB NOT NULL,
    "summary" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "last_message_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "author" "message_author" NOT NULL,
    "text" TEXT NOT NULL,
    "layer" SMALLINT,
    "topic" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- Buscar as conversas de um colaborador, da mais recente para a mais antiga
CREATE INDEX "conversations_employee_id_last_message_at_idx" ON "conversations"("employee_id", "last_message_at");

-- Mensagens de uma conversa, em ordem
CREATE INDEX "messages_conversation_id_created_at_idx" ON "messages"("conversation_id", "created_at");

-- Futura exclusão das mensagens antigas por data
CREATE INDEX "messages_created_at_idx" ON "messages"("created_at");

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
