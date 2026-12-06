import { z } from 'zod';
import { errorResponses } from '../../openapi/common.js';
import { accessTokenSecurity, dataEnvelope, jsonResponse, registry, timestamp } from '../../openapi/registry.js';
import { createSupportTicketBody, replySupportTicketBody, supportTicketType, ticketNumberParams } from './support.schemas.js';

const supportTicket = registry.register(
  'SupportTicket',
  z.object({
    number: z.number().int(),
    title: z.string(),
    description: z.string(),
    type: supportTicketType,
    priority: z.enum(['low', 'medium', 'high', 'urgent']),
    status: z.enum(['open', 'in_progress', 'waiting', 'resolved', 'closed']),
    createdAt: timestamp,
    updatedAt: timestamp,
    resolvedAt: timestamp.nullable(),
    comments: z.array(
      z.object({
        body: z.string(),
        author: z.string(),
        fromCustomer: z.boolean().openapi({ description: 'False for replies from the support team.' }),
        createdAt: timestamp,
      }),
    ),
  }),
);

const tags = ['Support'];
const unavailable = 'Answers 503 while the admin panel link is not configured or not reachable.';

registry.registerPath({
  method: 'get',
  path: '/v1/support/tickets',
  tags,
  summary: "This business's support tickets, newest first (at most 50)",
  description: unavailable,
  security: accessTokenSecurity,
  responses: { 200: jsonResponse('Tickets.', dataEnvelope(z.array(supportTicket))), ...errorResponses() },
});

registry.registerPath({
  method: 'post',
  path: '/v1/support/tickets',
  tags,
  summary: 'Ask the BillBanaoo team for help',
  description: unavailable,
  security: accessTokenSecurity,
  request: { body: { content: { 'application/json': { schema: createSupportTicketBody } } } },
  responses: { 201: jsonResponse('Created.', dataEnvelope(supportTicket)), ...errorResponses() },
});

registry.registerPath({
  method: 'get',
  path: '/v1/support/tickets/{number}',
  tags,
  summary: 'One ticket and its public replies',
  security: accessTokenSecurity,
  request: { params: ticketNumberParams },
  responses: { 200: jsonResponse('Ticket.', dataEnvelope(supportTicket)), ...errorResponses() },
});

registry.registerPath({
  method: 'post',
  path: '/v1/support/tickets/{number}/replies',
  tags,
  summary: 'Reply on a ticket',
  description: 'A reply on a waiting, resolved or closed ticket opens it again.',
  security: accessTokenSecurity,
  request: {
    params: ticketNumberParams,
    body: { content: { 'application/json': { schema: replySupportTicketBody } } },
  },
  responses: { 201: jsonResponse('Ticket with the reply.', dataEnvelope(supportTicket)), ...errorResponses() },
});
