import type { FastifyPluginAsync } from 'fastify';
import { findEmployee, employees } from '../data/loader.js';
import { itemsForEmployee } from '../domain/audience-filter.js';
import { HttpError } from '../errors.js';
import { currentKnowledgeBase } from '../knowledge/knowledge-base.js';
import type { KnowledgeItem, PublicKnowledgeItem, Employee } from '../domain/types.js';

// Remove os dados de confirmação (nascimento e CPF) antes de expor o perfil
function publicEmployee(employee: Employee) {
  if (!employee.cadastrado) return employee;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { confirmacao, ...rest } = employee;
  return rest;
}

// Remove a observação, que é anotação interna para o RH
function publicItem(item: KnowledgeItem): PublicKnowledgeItem {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { observacao, ...rest } = item;
  return rest;
}

// Rotas de leitura da base de conhecimento e dos perfis de demonstração
export const knowledgeBaseRoutes: FastifyPluginAsync = async (app) => {
  app.get('/perfis', async () => employees.map(publicEmployee));

  app.get('/temas', async () => currentKnowledgeBase().topics);

  app.get<{ Querystring: { perfilId?: string } }>('/base', async (request) => {
    const { perfilId } = request.query;
    const { items, topics } = currentKnowledgeBase();
    if (perfilId === undefined) return { itens: items.map(publicItem), temas: topics };

    const employee = findEmployee(perfilId);
    if (!employee) throw new HttpError(404, `Perfil "${perfilId}" não encontrado.`);

    return { itens: itemsForEmployee(employee, items).map(publicItem), temas: topics };
  });
};
