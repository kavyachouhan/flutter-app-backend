/**
 * Help & support. Tickets live in the Nexorynth admin panel, where the team
 * answers them; this module is a thin, tenant-checked proxy to its tickets API
 * (ADMIN_PANEL_URL + ADMIN_PANEL_KEY, the project's API key from the panel).
 *
 * Each ticket carries externalRef `tenant:<tenantId>`, and a ticket is only
 * shown to the business whose ref it carries, so one shop never sees
 * another's tickets even though the panel holds them all under one key.
 */
import { env } from '../../config/env.js';
import { withReadTransaction } from '../../db/tx.js';
import { requireAuthContext } from '../../lib/context.js';
import { DependencyError, NotFoundError } from '../../lib/errors.js';
import { membersRepository } from '../members/members.repository.js';
import { tenantsRepository } from '../tenants/tenants.repository.js';
import type { CreateSupportTicketBody, ReplySupportTicketBody } from './support.schemas.js';

const PANEL_TIMEOUT_MS = 10_000;

interface PanelTicket {
  number: number;
  title: string;
  description: string;
  type: string;
  priority: string;
  status: string;
  externalRef: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  comments: { body: string; author: string; fromCustomer: boolean; createdAt: string }[];
}

export type SupportTicket = Omit<PanelTicket, 'externalRef'>;

async function panel<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  if (!env.ADMIN_PANEL_URL || !env.ADMIN_PANEL_KEY) throw new DependencyError('support');
  let res: Response;
  try {
    res = await fetch(env.ADMIN_PANEL_URL.replace(/\/+$/, '') + path, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.ADMIN_PANEL_KEY}` },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(PANEL_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new DependencyError('support', { cause });
  }
  if (res.status === 404) throw new NotFoundError('Ticket');
  if (!res.ok) throw new DependencyError('support', { cause: new Error(`admin panel answered ${res.status}`) });
  return (await res.json()) as T;
}

const refFor = (tenantId: string) => `tenant:${tenantId}`;

function toSupportTicket({ externalRef: _ref, ...ticket }: PanelTicket): SupportTicket {
  return ticket;
}

async function ownTicket(number: number): Promise<PanelTicket> {
  const { tenantId } = requireAuthContext();
  const { ticket } = await panel<{ ticket: PanelTicket }>('GET', `/api/v1/tickets/${number}`);
  // Another business's ticket answers exactly like a missing one.
  if (ticket.externalRef !== refFor(tenantId)) throw new NotFoundError('Ticket');
  return ticket;
}

function whoIsAsking() {
  const { userId } = requireAuthContext();
  return withReadTransaction(async (tx) => {
    const [tenant, member] = await Promise.all([
      tenantsRepository.findCurrent(tx),
      membersRepository.findByUser(tx, userId),
    ]);
    return { tenant, member };
  });
}

export async function listSupportTickets(): Promise<SupportTicket[]> {
  const { tenantId } = requireAuthContext();
  const { tickets } = await panel<{ tickets: PanelTicket[] }>(
    'GET',
    `/api/v1/tickets?externalRef=${encodeURIComponent(refFor(tenantId))}&limit=50`,
  );
  return tickets.map(toSupportTicket);
}

export async function createSupportTicket(body: CreateSupportTicketBody): Promise<SupportTicket> {
  const { tenantId, role } = requireAuthContext();
  const { tenant, member } = await whoIsAsking();
  const { ticket } = await panel<{ ticket: PanelTicket }>('POST', '/api/v1/tickets', {
    title: body.title,
    description: body.description,
    type: body.type,
    priority: body.priority,
    reporter: {
      name: member?.name ?? tenant?.name ?? '',
      email: tenant?.email ?? '',
      phone: member?.phone ?? tenant?.phone ?? '',
    },
    externalRef: refFor(tenantId),
    metadata: { customer: { id: tenantId, name: tenant?.name ?? '' }, role, screen: body.screen },
  });
  return toSupportTicket(ticket);
}

export async function getSupportTicket(number: number): Promise<SupportTicket> {
  return toSupportTicket(await ownTicket(number));
}

export async function replyToSupportTicket(
  number: number,
  body: ReplySupportTicketBody,
): Promise<SupportTicket> {
  const ticket = await ownTicket(number);
  const { tenant, member } = await whoIsAsking();
  const out = await panel<{ ticket: PanelTicket }>('POST', `/api/v1/tickets/${ticket.number}/comments`, {
    body: body.body,
    authorName: member?.name ?? tenant?.name ?? '',
  });
  return toSupportTicket(out.ticket);
}
