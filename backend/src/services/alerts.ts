import { BudgetAlert, type UserDocument } from '../models/index.js';
import { env } from '../config/env.js';
import { currentMonth } from '../utils/core.js';
import { bucketViews } from './finance.js';
import { sendMail } from './mailer.js';

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
  }).format(minor / 100);
const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

interface Breach {
  scope: string;
  label: string;
  budget: number;
  spent: number;
}

/**
 * Emails the account owner the first time this month's total budget, or a bucket budget,
 * is exceeded. Each (month, scope, budget amount) is alerted at most once.
 */
export async function checkBudgetAlerts(user: UserDocument, month: string) {
  if (user.isDemo || !user.emailAlerts || month !== currentMonth(user.timezone)) return;
  const buckets = await bucketViews(user, month);
  const budget = buckets.reduce((s, b) => s + b.budget, 0);
  const spent = buckets.reduce((s, b) => s + b.spent, 0);
  const breaches: Breach[] = [
    ...(budget > 0 && spent > budget
      ? [{ scope: 'total', label: 'Your monthly plan', budget, spent }]
      : []),
    ...buckets
      .filter((b) => !b.isArchived && b.budget > 0 && b.spent > b.budget)
      .map((b) => ({ scope: b.id, label: b.name, budget: b.budget, spent: b.spent })),
  ];
  const claimed: Breach[] = [];
  for (const breach of breaches) {
    try {
      await BudgetAlert.create({ userId: user._id, monthKey: month, ...breach });
      claimed.push(breach);
    } catch (e) {
      if (!(typeof e === 'object' && e && 'code' in e && e.code === 11000)) throw e;
    }
  }
  if (!claimed.length) return;
  try {
    await sendMail(alertMessage(user, month, claimed));
  } catch (error) {
    // Release the claims so the next expense or budget change retries the email.
    await BudgetAlert.deleteMany({
      userId: user._id,
      monthKey: month,
      $or: claimed.map(({ scope, budget }) => ({ scope, budget })),
    });
    throw error;
  }
}

function alertMessage(user: UserDocument, month: string, breaches: Breach[]) {
  const currency = user.currency;
  const title = monthName(month);
  const lines = breaches.map(
    (b) =>
      `${b.label}: ${money(b.spent, currency)} spent of ${money(b.budget, currency)} ` +
      `(${money(b.spent - b.budget, currency)} over)`,
  );
  const subject =
    breaches.length === 1
      ? `${breaches[0].label} is over budget for ${title}`
      : `${breaches.length} budgets exceeded for ${title}`;
  const link = `${env.appUrl.replace(/\/$/, '')}/buckets`;
  const text = [
    `Hi ${user.name},`,
    '',
    `A quick heads-up from FinTrack: you've gone over budget in ${title}.`,
    '',
    ...lines.map((l) => `• ${l}`),
    '',
    `Review your buckets: ${link}`,
    '',
    'You can turn these emails off in Settings.',
  ].join('\n');
  const rows = breaches
    .map(
      (b) =>
        `<tr><td style="padding:8px 12px;border-bottom:1px solid #e6ebe2">${escapeHtml(b.label)}</td>` +
        `<td style="padding:8px 12px;border-bottom:1px solid #e6ebe2;text-align:right">${money(b.spent, currency)} / ${money(b.budget, currency)}</td>` +
        `<td style="padding:8px 12px;border-bottom:1px solid #e6ebe2;text-align:right;color:#a5483f">+${money(b.spent - b.budget, currency)}</td></tr>`,
    )
    .join('');
  const html = `<div style="font-family:Arial,sans-serif;color:#22352a;max-width:560px">
<p>Hi ${escapeHtml(user.name)},</p>
<p>A quick heads-up from FinTrack: you've gone over budget in <strong>${title}</strong>.</p>
<table style="border-collapse:collapse;width:100%;font-size:14px">
<tr><th style="text-align:left;padding:8px 12px">Budget</th><th style="text-align:right;padding:8px 12px">Spent / limit</th><th style="text-align:right;padding:8px 12px">Over</th></tr>
${rows}
</table>
<p><a href="${escapeHtml(link)}" style="color:#356342">Review your buckets</a></p>
<p style="font-size:12px;color:#7d887f">You can turn these emails off in Settings.</p>
</div>`;
  return { to: user.email, subject, text, html };
}

// Checks run after the response is sent so a slow mail server never delays saving an expense.
const pending = new Set<Promise<void>>();
export function queueBudgetCheck(user: UserDocument, month: string) {
  const job = checkBudgetAlerts(user, month)
    .catch((error) =>
      console.error('Budget alert failed:', error instanceof Error ? error.message : error),
    )
    .finally(() => pending.delete(job));
  pending.add(job);
}
/** Resolves once every queued budget check has finished. Used by tests and shutdown. */
export async function flushBudgetAlerts() {
  while (pending.size) await Promise.all(pending);
}
