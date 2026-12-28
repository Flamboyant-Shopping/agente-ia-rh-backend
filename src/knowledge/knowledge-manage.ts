import { parseArgs } from 'node:util';
import type {
  KnowledgeVersionRepository,
  PublishedKnowledgeRepository,
  StoredVersion,
  VersionedItem,
} from '../database/knowledge.js';
import type { SearchQuestion } from '../evaluation/search-measure.js';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import { findPersonalData } from '../security/personal-data-check.js';
import { runPreview } from './knowledge-preview.js';
import {
  approvedOf,
  assertDifferentPeople,
  CommandRefusal,
  draftOf,
  findItem,
  parseDraft,
  planApproval,
  planDraft,
  planInactivation,
  planRestore,
  requiredText,
  requireDraft,
  STATUS_LABELS,
  toDraftFile,
} from './knowledge-versions.js';
import { compareContent, type VersionContent } from './version-content.js';

// Comandos de rascunho, prévia, aprovação, inativação e histórico (src/scripts/manage-knowledge-base.ts).

export const USAGE = `Comandos:
  list
  history ITEM [--version N]        com --version, mostra a versão no formato do arquivo de rascunho
  draft --file ARQUIVO [--replace-draft]        ARQUIVO "-" lê da entrada padrão
  preview ITEM
  approve ITEM --written-by NOME --approved-by NOME [--override-limits MOTIVO]
  inactivate ITEM --by NOME --reason MOTIVO
  restore ITEM --version N [--replace-draft]`;

const OPTIONS = {
  file: { type: 'string' },
  version: { type: 'string' },
  'replace-draft': { type: 'boolean' },
  'written-by': { type: 'string' },
  'approved-by': { type: 'string' },
  'override-limits': { type: 'string' },
  by: { type: 'string' },
  reason: { type: 'string' },
} as const;
type OptionName = keyof typeof OPTIONS;

interface CommandShape {
  takesItem: boolean;
  required: readonly OptionName[];
  optional: readonly OptionName[];
}

const COMMANDS = {
  list: { takesItem: false, required: [], optional: [] },
  history: { takesItem: true, required: [], optional: ['version'] },
  draft: { takesItem: false, required: ['file'], optional: ['replace-draft'] },
  preview: { takesItem: true, required: [], optional: [] },
  approve: { takesItem: true, required: ['written-by', 'approved-by'], optional: ['override-limits'] },
  inactivate: { takesItem: true, required: ['by', 'reason'], optional: [] },
  restore: { takesItem: true, required: ['version'], optional: ['replace-draft'] },
} as const satisfies Record<string, CommandShape>;
type CommandName = keyof typeof COMMANDS;

export type ManageCommand =
  | { name: 'list' }
  | { name: 'history'; itemId: string; version?: number }
  | { name: 'draft'; file: string; replaceDraft: boolean }
  | { name: 'preview'; itemId: string }
  | { name: 'approve'; itemId: string; writtenBy: string; approvedBy: string; limitOverrideReason?: string }
  | { name: 'inactivate'; itemId: string; inactivatedBy: string; reason: string }
  | { name: 'restore'; itemId: string; version: number; replaceDraft: boolean };

const refuseUsage = (problem: string) => new CommandRefusal(`${problem}\n\n${USAGE}`);

function readArguments(args: string[]) {
  try {
    return parseArgs({ args, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw refuseUsage(error instanceof Error ? error.message : String(error));
  }
}

function toVersionNumber(value: string): number {
  if (!/^[1-9]\d{0,8}$/.test(value)) throw refuseUsage('--version precisa ser o número de uma versão.');
  return Number(value);
}

/** Confere os argumentos, antes de abrir o banco. Opção que o comando não usa é recusada */
export function parseManageCommand(args: string[]): ManageCommand {
  const { values, positionals } = readArguments(args);
  const [name = '', itemId = '', ...rest] = positionals;
  if (!Object.hasOwn(COMMANDS, name)) throw refuseUsage(name ? `O comando "${name}" não existe.` : 'Informe o comando.');
  const command = name as CommandName;
  const { takesItem, required, optional }: CommandShape = COMMANDS[command];
  if (takesItem && !itemId) throw refuseUsage(`Informe o item de ${command}.`);
  if (rest.length > 0 || (!takesItem && itemId)) throw refuseUsage('Há argumentos a mais. Textos com espaço vão entre aspas.');
  const allowed: readonly string[] = [...required, ...optional];
  const unknown = Object.keys(values).find((option) => !allowed.includes(option));
  if (unknown) throw refuseUsage(`${command} não usa --${unknown}.`);
  const missing = required.find((option) => values[option] === undefined);
  if (missing) throw refuseUsage(`${command} exige --${missing}.`);

  const replaceDraft = values['replace-draft'] ?? false;
  switch (command) {
    case 'list':
      return { name: command };
    case 'history':
      return { name: command, itemId, ...(values.version !== undefined && { version: toVersionNumber(values.version) }) };
    case 'draft':
      return { name: command, file: requiredText(values.file!, 'o arquivo do rascunho'), replaceDraft };
    case 'preview':
      return { name: command, itemId };
    case 'approve': {
      const writtenBy = requiredText(values['written-by']!, 'quem escreveu');
      const approvedBy = requiredText(values['approved-by']!, 'quem aprovou');
      assertDifferentPeople(writtenBy, approvedBy);
      const reason = values['override-limits'];
      return {
        name: command,
        itemId,
        writtenBy,
        approvedBy,
        ...(reason !== undefined && { limitOverrideReason: requiredText(reason, 'o motivo de aprovar com o limite descumprido') }),
      };
    }
    case 'inactivate':
      return {
        name: command,
        itemId,
        inactivatedBy: requiredText(values.by!, 'quem inativou'),
        reason: requiredText(values.reason!, 'o motivo'),
      };
    case 'restore':
      return { name: command, itemId, version: toVersionNumber(values.version!), replaceDraft };
  }
}

export interface ManageDependencies {
  versions: KnowledgeVersionRepository;
  published: PublishedKnowledgeRepository;
  readDraftFile: (path: string) => string;
  /** Perguntas da avaliação que passam pela busca */
  readQuestions: () => SearchQuestion[];
  print: (line: string) => void;
  /** Avisos, separados do resultado: o JSON de history --version pode ir direto para um arquivo */
  warn: (line: string) => void;
}

/** Textos em que alguém pode ter posto um dado pessoal, com o nome de cada um. revisadoEm e o prazo são sempre datas */
function textsOf({ topic, mainQuestion, variations, approvedAnswer, audience, reviewOwner, internalNote }: VersionContent) {
  return Object.entries({
    tema: topic,
    perguntaPrincipal: mainQuestion,
    variacoes: variations.join('\n'),
    respostaAprovada: approvedAnswer,
    publico: [...(audience.departments ?? []), ...(audience.units ?? [])].join('\n'),
    responsavelRevisao: reviewOwner,
    observacao: internalNote ?? '',
  });
}

const historyTextsOf = (version: StoredVersion) =>
  Object.entries({
    'quem escreveu': version.writtenBy ?? '',
    'quem aprovou': version.approvedBy ?? '',
    'motivo do limite': version.limitOverrideReason ?? '',
    'quem inativou': version.inactivatedBy ?? '',
    'motivo da inativação': version.inactivationReason ?? '',
  });

function warnPersonalData(origin: string, texts: [string, string][], warn: (line: string) => void) {
  const found = texts.flatMap(([label, text]) => {
    const kinds = findPersonalData(text);
    return kinds.length > 0 ? [`${label}: ${kinds.join(', ')}`] : [];
  });
  if (found.length > 0) warn(`AVISO: possível dado pessoal em ${origin}. ${found.join('; ')}.`);
}

const formatMoment = (date: Date) => date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const formatDeadline = (validUntil: string | null) => (validUntil === null ? 'sem prazo' : `vale até ${validUntil}`);

function printList(stored: VersionedItem[], today: string, print: (line: string) => void) {
  if (stored.length === 0) print('O banco não tem nenhum item.');
  for (const item of stored) {
    const [approved, draft] = [approvedOf(item), draftOf(item)];
    const isExpired = approved?.validUntil != null && approved.validUntil < today;
    const situation = approved
      ? `versão ${approved.version} aprovada, ${formatDeadline(approved.validUntil)}${isExpired ? ' (VENCIDA)' : ''}`
      : 'sem versão aprovada';
    const topic = (approved ?? draft ?? item.versions[0])?.content.topic ?? '-';
    print(`${item.id} | ${topic} | ${situation}${draft ? ` | rascunho: versão ${draft.version}` : ''}`);
  }
}

function printHistory({ id, versions }: VersionedItem, print: (line: string) => void) {
  print(`Item ${id}, da versão mais nova para a mais antiga:`);
  versions.forEach((version, index) => {
    print('');
    print(
      `Versão ${version.version}: ${STATUS_LABELS[version.status]}, ${formatDeadline(version.validUntil)}, ` +
        `criada em ${formatMoment(version.createdAt)}${version.source === 'base_json' ? ' pela carga do base.json' : ''}`,
    );
    if (version.writtenBy) print(`  escrita por ${version.writtenBy}`);
    if (version.approvedBy && version.approvedAt) print(`  aprovada por ${version.approvedBy} em ${formatMoment(version.approvedAt)}`);
    if (version.limitOverrideReason) print(`  aprovada com limite da busca descumprido. Motivo: ${version.limitOverrideReason}`);
    if (version.inactivatedAt) {
      const how = version.inactivatedBy
        ? `inativada por ${version.inactivatedBy}. Motivo: ${version.inactivationReason}`
        : 'substituída por outra versão';
      print(`  ${how} (${formatMoment(version.inactivatedAt)})`);
    }
    const previous = versions[index + 1];
    if (previous) {
      const fields = compareContent(previous.content, version.content).map(({ field }) => field);
      if (previous.validUntil !== version.validUntil) fields.push('validUntil');
      print(`  mudou em relação à versão ${previous.version}: ${fields.join(', ') || 'nada'}`);
    }
    const same = versions.slice(index + 2).find(({ contentHash }) => contentHash === version.contentHash);
    if (same) print(`  mesmo conteúdo da versão ${same.version}`);
  });
}

async function execute(command: ManageCommand, dependencies: ManageDependencies): Promise<number> {
  const { versions, published, print, warn } = dependencies;
  const today = dayInSaoPaulo(new Date());
  switch (command.name) {
    case 'list': {
      const stored = await versions.findVersions();
      printList(stored, today, print);
      for (const item of stored) {
        for (const version of [approvedOf(item), draftOf(item)]) {
          if (version) warnPersonalData(`${item.id}, versão ${version.version}`, textsOf(version.content), warn);
        }
      }
      return 0;
    }
    case 'history': {
      const item = findItem(await versions.findVersions(), command.itemId);
      const shown = item.versions.filter(({ version }) => command.version === undefined || version === command.version);
      if (command.version === undefined) printHistory(item, print);
      else if (shown.length === 0) throw new CommandRefusal(`O item ${item.id} não tem a versão ${command.version}.`);
      else print(toDraftFile(item.id, shown[0]));
      for (const version of shown) {
        warnPersonalData(`${item.id}, versão ${version.version}`, [...textsOf(version.content), ...historyTextsOf(version)], warn);
      }
      return 0;
    }
    case 'draft': {
      const draft = parseDraft(dependencies.readDraftFile(command.file));
      warnPersonalData(`rascunho de ${draft.itemId}`, textsOf(draft.content), warn);
      let version = 0;
      await versions.changeVersions((stored) => {
        const change = planDraft(stored, draft, command.replaceDraft);
        version = change.version;
        return change;
      });
      print(`Rascunho gravado: versão ${version} do item ${draft.itemId}. Ele não vai para o atendimento antes da aprovação.`);
      return 0;
    }
    case 'restore': {
      let restored: ReturnType<typeof planRestore> | undefined;
      await versions.changeVersions((stored) => {
        restored = planRestore(stored, command.itemId, command.version, command.replaceDraft);
        return restored;
      });
      const { version, content, validUntil } = restored!;
      warnPersonalData(`rascunho de ${command.itemId}`, textsOf(content), warn);
      print(`Rascunho gravado: versão ${version} do item ${command.itemId}, com o conteúdo da versão ${command.version}.`);
      if (validUntil !== null && validUntil < today) {
        warn(
          `AVISO: o prazo dessa versão terminou em ${validUntil}, e a aprovação vai recusar. Salve o texto com ` +
            `history ${command.itemId} --version ${command.version}, troque o validUntil e use draft --replace-draft.`,
        );
      }
      return 0;
    }
    case 'preview': {
      const stored = await versions.findVersions();
      const draft = requireDraft(stored, command.itemId);
      warnPersonalData(`rascunho de ${command.itemId}`, textsOf(draft.content), warn);
      const { unmetLimits } = await runPreview(published, stored, command.itemId, dependencies.readQuestions(), today, print);
      print('Nada foi gravado.');
      return unmetLimits.length > 0 ? 1 : 0;
    }
    case 'approve': {
      const { itemId, writtenBy, approvedBy } = command;
      const stored = await versions.findVersions();
      const draft = requireDraft(stored, itemId);
      const typed: [string, string][] = [
        ['quem escreveu', writtenBy],
        ['quem aprovou', approvedBy],
        ['motivo do limite', command.limitOverrideReason ?? ''],
      ];
      warnPersonalData(`rascunho de ${itemId}`, [...textsOf(draft.content), ...typed], warn);
      const preview = await runPreview(published, stored, itemId, dependencies.readQuestions(), today, print);
      const hasUnmetLimits = preview.unmetLimits.length > 0;
      if (hasUnmetLimits && !command.limitOverrideReason) {
        throw new CommandRefusal('Nada foi aprovado: há limite descumprido. Para aprovar assim mesmo, use --override-limits com o motivo.');
      }
      const limitOverrideReason = hasUnmetLimits ? command.limitOverrideReason! : null;
      // O dia de novo: a prévia pode ter passado da meia-noite
      await versions.changeVersions((current) =>
        planApproval(current, itemId, preview, { writtenBy, approvedBy, limitOverrideReason }, dayInSaoPaulo(new Date())),
      );
      print(`Aprovada a versão ${draft.version} do item ${itemId}, escrita por ${writtenBy} e aprovada por ${approvedBy}.`);
      if (hasUnmetLimits) print('O motivo de aprovar com limite descumprido ficou no histórico.');
      else if (command.limitOverrideReason) print('Nenhum limite foi descumprido: o motivo de --override-limits não foi registrado.');
      print('Com KNOWLEDGE_SOURCE=database, a API passa a usar em até 30 segundos, mais o tempo de gerar os vetores.');
      return 0;
    }
    case 'inactivate': {
      const { itemId, inactivatedBy, reason } = command;
      warnPersonalData('nome e motivo informados', [['quem inativou', inactivatedBy], ['motivo', reason]], warn);
      let content: VersionContent | undefined;
      await versions.changeVersions((stored) => {
        content = approvedOf(findItem(stored, itemId))?.content;
        return planInactivation(stored, itemId, inactivatedBy, reason, today);
      });
      if (content) warnPersonalData(`${itemId}, versão inativada`, textsOf(content), warn);
      print(`Item ${itemId} inativado por ${inactivatedBy}. O histórico continua no banco.`);
      print('Com KNOWLEDGE_SOURCE=database, a API deixa de usar em até 30 segundos.');
      return 0;
    }
  }
}

/** Devolve o código de saída. Pedido recusado mostra o motivo e sai com 1; erro do banco segue para quem chamou */
export async function runManage(command: ManageCommand, dependencies: ManageDependencies): Promise<number> {
  try {
    return await execute(command, dependencies);
  } catch (error) {
    if (!(error instanceof CommandRefusal)) throw error;
    dependencies.warn(error.message);
    return 1;
  }
}
