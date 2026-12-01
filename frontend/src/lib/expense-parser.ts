type Category = { id: string; name: string; icon: string; isArchived: boolean };
export type ExpenseDraft = {
  description: string;
  amount: string;
  date: string;
  bucketId: string;
  notes: string;
  requestId?: string;
};
export function parseExpenseMessage(
  text: string,
  currency: string,
  today: string,
  buckets: Category[],
) {
  if (!text.trim() || text.length > 2000)
    throw new Error('Paste one message or a short expense, up to 2,000 characters.');
  const input = text.replace(/\s+/g, ' ').trim();
  if (/(?:^|[\s₹$€£])[-−]\s*\d/.test(input))
    throw new Error('Negative amounts need manual review. Enter a positive expense amount.');
  if (/\b(otp|verification code|one[ -]?time password|one[ -]?time code)\b/i.test(input))
    throw new Error('This looks like a verification message. Enter an expense message instead.');
  if (
    /\b(credited|credit received|received|refund(?:ed)?|revers(?:al|ed)|failed|declined|pending|request(?:ed)?|due|scheduled)\b/i.test(
      input,
    )
  )
    throw new Error(
      'This may be a credit, refund or incomplete payment. Use manual entry after checking the transaction.',
    );
  const withoutBalance = input.split(
    /\b(?:avl\.?|avail(?:able)?|closing|current|remaining)\s*(?:a\/c\s*)?(?:bal(?:ance)?\.?|limit)\b|\bbal(?:ance)?\s*[:=]/i,
  )[0];
  if (
    /\b(bank|account|a\/c|acct|card|balance|limit)\b/i.test(input) &&
    !/\b(debit(?:ed)?|spent|paid|purchase|withdrawn|charged)\b/i.test(input)
  ) {
    throw new Error('This does not clearly identify a completed debit. Please use manual entry.');
  }
  const matches = [
    ...withoutBalance.matchAll(
      /(₹|\$|€|£|\bINR\b|\bRs\.?|\bUSD\b|\bEUR\b|\bGBP\b)\s*:?\s*(\d[\d,]*(?:\.\d+)?)(?![\dA-Za-z.])/gi,
    ),
  ];
  if (matches.length > 1)
    throw new Error(
      'I found more than one amount. Enter the expense manually so the balance or fees are not mistaken for the payment.',
    );
  let amountText = '',
    description = '',
    date = today;
  const warnings: string[] = [];
  const foundDate =
    input.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/) ||
    input.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/);
  if (foundDate) {
    const [, a, b, c] = foundDate;
    date =
      a.length === 4
        ? `${a}-${b}-${c}`
        : `${c.length === 2 ? '20' + c : c}-${b.padStart(2, '0')}-${a.padStart(2, '0')}`;
    const valid = new Date(`${date}T12:00:00Z`);
    if (
      Number.isNaN(valid.getTime()) ||
      valid.toISOString().slice(0, 10) !== date ||
      date > today ||
      date < '2000-01-01'
    ) {
      date = '';
      warnings.push('Check the date. The message contains an invalid or future date.');
    } else if (a.length !== 4)
      warnings.push('Numeric message dates are read as day/month/year. Please check the date.');
  } else warnings.push('No supported date found. Today is selected, so check it before saving.');
  if (matches.length) {
    const token = matches[0][1].toUpperCase();
    const detected = /^(₹|RS\.?|INR)$/.test(token)
      ? 'INR'
      : /^(\$|USD)$/.test(token)
        ? 'USD'
        : /^(€|EUR)$/.test(token)
          ? 'EUR'
          : 'GBP';
    if (detected !== currency)
      throw new Error(
        `This message uses ${detected}, but your account uses ${currency}. No currency conversion is applied.`,
      );
    if (
      !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(matches[0][2]) ||
      /^\s*(?:k\b|lakh|crore|million)/i.test(
        withoutBalance.slice(matches[0].index! + matches[0][0].length),
      )
    ) {
      throw new Error(
        'Use the full amount with standard separators and at most two decimal places.',
      );
    }
    amountText = matches[0][2].replaceAll(',', '');
    const merchant = withoutBalance.match(
      /\b(?:at|to|towards)\s+([a-z][a-z0-9 .&'_-]{1,60}?)(?=\s+(?:on|via|using|ref|upi|txn|avl|bal|for)\b|[.;]|$)/i,
    );
    description = merchant?.[1].trim() || '';
  } else {
    const short = withoutBalance.replace(foundDate?.[0] || /$^/, '');
    if (/\b(bank|account|a\/c|card|balance|txn|ref|upi)\b/i.test(short))
      throw new Error('I couldn’t identify a clear payment amount. Please use manual entry.');
    const numbers = [...short.matchAll(/\b\d+(?:\.\d+)?\b/g)];
    if (numbers.length !== 1)
      throw new Error('Try a short note like “coffee 120” or paste one debit message.');
    amountText = numbers[0][0];
    description = short
      .replace(numbers[0][0], '')
      .replace(/\b(paid|spent|bought|for|on|today)\b/gi, '')
      .trim();
  }
  if (
    !/^\d+(\.\d{1,2})?$/.test(amountText) ||
    Number(amountText) <= 0 ||
    Number(amountText) > 10_000_000
  )
    throw new Error(
      'The amount must be positive with at most two decimal places. Please check the message.',
    );
  if (!description) {
    const clean = withoutBalance
      .replace(matches[0]?.[0] || /$^/, '')
      .replace(foundDate?.[0] || /$^/, '')
      .replace(/\b(paid|spent|bought|for|on|today)\b/gi, '')
      .trim();
    description = /\b(a\/c|acct|account|card|debited|ref|txn|upi)\b/i.test(clean) ? '' : clean;
  }
  if (description.length < 2 || /\b(a\/c|acct|account|card)\b/i.test(description)) {
    description = '';
    warnings.push('Add a short description for this expense.');
  }
  const hints: [RegExp, string[]][] = [
    [
      /coffee|cafe|swiggy|zomato|restaurant|lunch|dinner|grocer|food|tea\b/i,
      ['coffee', 'utensils'],
    ],
    [/uber|ola\b|cab|metro|bus\b|train|travel/i, ['plane', 'car']],
    [/amazon|flipkart|shopping|clothes/i, ['shopping']],
    [/netflix|spotify|subscription/i, ['subscriptions']],
    [/electric|power|internet|recharge|utility/i, ['zap']],
    [/pharmacy|hospital|medicine/i, ['health']],
  ];
  const hint = hints.find(([re]) => re.test(description));
  const bucket = hint ? buckets.find((b) => !b.isArchived && hint[1].includes(b.icon)) : undefined;
  warnings.push(
    bucket
      ? `Suggested ${bucket.name}. Check the bucket before saving.`
      : 'Choose the right bucket below.',
  );
  return {
    draft: {
      description: description.slice(0, 160),
      amount: amountText,
      date,
      bucketId: bucket?.id || '',
      notes: '',
    } satisfies ExpenseDraft,
    warnings,
  };
}

export async function messageRequestId(text: string, userId: string) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${userId}:${text.replace(/\s+/g, ' ').trim().toLowerCase()}`),
  );
  const bytes = new Uint8Array(hash).slice(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
