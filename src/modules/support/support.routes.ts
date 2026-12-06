import { Router } from 'express';
import { requirePermission } from '../../middleware/authorize.js';
import { validate, validated } from '../../middleware/validate.js';
import * as service from './support.service.js';
import { createSupportTicketBody, replySupportTicketBody, ticketNumberParams } from './support.schemas.js';

export const supportRouter: Router = Router();

// Every role can ask for help, so this rides on tenant:read, which they all hold.
supportRouter.get('/tickets', requirePermission('tenant:read'), async (_req, res) => {
  res.json({ data: await service.listSupportTickets() });
});

const create = { body: createSupportTicketBody };
supportRouter.post('/tickets', requirePermission('tenant:read'), validate(create), async (req, res) => {
  const { body } = validated<typeof create>(req);
  res.status(201).json({ data: await service.createSupportTicket(body) });
});

const byNumber = { params: ticketNumberParams };
supportRouter.get('/tickets/:number', requirePermission('tenant:read'), validate(byNumber), async (req, res) => {
  const { params } = validated<typeof byNumber>(req);
  res.json({ data: await service.getSupportTicket(params.number) });
});

const reply = { params: ticketNumberParams, body: replySupportTicketBody };
supportRouter.post(
  '/tickets/:number/replies',
  requirePermission('tenant:read'),
  validate(reply),
  async (req, res) => {
    const { params, body } = validated<typeof reply>(req);
    res.status(201).json({ data: await service.replyToSupportTicket(params.number, body) });
  },
);
