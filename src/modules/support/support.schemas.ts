import { z } from 'zod';
import { nonEmpty } from '../../lib/validators.js';

export const SUPPORT_TICKET_TYPES = ['bug', 'feature', 'support', 'billing', 'other'] as const;
export const supportTicketType = z.enum(SUPPORT_TICKET_TYPES);

export const createSupportTicketBody = z.object({
  title: nonEmpty.max(160),
  description: z.string().trim().max(5000).default(''),
  type: supportTicketType.default('support'),
  priority: z.enum(['medium', 'high']).default('medium'),
  /** The screen the user was on, to help reproduce the problem. */
  screen: z.string().trim().max(200).optional(),
});
export type CreateSupportTicketBody = z.infer<typeof createSupportTicketBody>;

export const replySupportTicketBody = z.object({ body: nonEmpty.max(5000) });
export type ReplySupportTicketBody = z.infer<typeof replySupportTicketBody>;

export const ticketNumberParams = z.object({ number: z.coerce.number().int().positive() });
