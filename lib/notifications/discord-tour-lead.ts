import type { TourLeadNotificationStatus } from '@/lib/tours';

export interface DiscordTourLeadNotificationInput {
  leadId: string;
  shopName: string;
  tourName: string;
  requestedDate: string;
  riders: number;
  name: string;
  email: string;
  phone?: string | null;
  message?: string | null;
  includeSimilarShops?: boolean;
}

const MAX_MESSAGE_EXCERPT = 400;
const DISCORD_TIMEOUT_MS = 5000;

/**
 * Sends a fail-open Discord webhook embed for a newly captured Tour Lead.
 * Never throws: returns 'sent', 'failed', or 'skipped'.
 */
export async function notifyDiscordTourLead(
  input: DiscordTourLeadNotificationInput
): Promise<Exclude<TourLeadNotificationStatus, 'pending'>> {
  const webhookUrl = process.env.DISCORD_TOUR_LEADS_WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    return 'skipped';
  }

  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const adminLink = `${siteUrl}/admin/tours/leads?lead=${encodeURIComponent(input.leadId)}`;

  const trimmedMessage = input.message?.trim() || '';
  const messageExcerpt =
    trimmedMessage.length > MAX_MESSAGE_EXCERPT
      ? `${trimmedMessage.slice(0, MAX_MESSAGE_EXCERPT - 1)}…`
      : trimmedMessage;

  const fields = [
    { name: 'Shop', value: input.shopName, inline: true },
    { name: 'Tour', value: input.tourName, inline: true },
    { name: 'Requested Date', value: input.requestedDate, inline: true },
    { name: 'Riders', value: String(input.riders), inline: true },
    { name: 'Rider Name', value: input.name, inline: true },
    { name: 'Email', value: input.email, inline: true },
  ];

  if (input.phone?.trim()) {
    fields.push({ name: 'Phone / WhatsApp', value: input.phone.trim(), inline: true });
  }

  fields.push({
    name: 'Compare Similar Shops',
    value: input.includeSimilarShops ? 'Yes — check alternatives' : 'No — this shop only',
    inline: true,
  });

  if (messageExcerpt) {
    fields.push({ name: 'Message', value: messageExcerpt, inline: false });
  }

  fields.push({
    name: 'Admin Inbox',
    value: `[Open lead in GMR Admin](${adminLink})`,
    inline: false,
  });

  const riderLabel = input.riders === 1 ? '1 rider' : `${input.riders} riders`;
  const compareSuffix = input.includeSimilarShops ? ' · Compare alternatives' : '';
  const payload = {
    content: `New tour lead for **${input.shopName}** — ${input.tourName} (${riderLabel}, ${input.requestedDate})${compareSuffix}`,
    embeds: [
      {
        title: `New Tour Lead: ${input.tourName}`,
        description: `Request submitted for **${input.shopName}**`,
        color: 0x2563eb,
        fields,
        timestamp: new Date().toISOString(),
      },
    ],
  };

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.error('Discord tour lead webhook returned non-OK status:', response.status);
      return 'failed';
    }

    return 'sent';
  } catch (error) {
    console.error('Discord tour lead webhook failed:', error);
    return 'failed';
  }
}
