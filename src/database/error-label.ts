/** Só o tipo e o código: a mensagem de erro do Prisma ou do banco pode trazer o texto da conversa */
export function errorLabel(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? `${error.name} ${code}` : error.name;
}
