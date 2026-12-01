import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExpenseMessage, messageRequestId } from '../../frontend/src/lib/expense-parser.ts';
const buckets = [
  { id: 'food', name: 'Food', icon: 'utensils', isArchived: false },
  { id: 'archived', name: 'Old travel', icon: 'plane', isArchived: true },
];
const parse = (text: string, currency = 'INR') =>
  parseExpenseMessage(text, currency, '2026-11-30', buckets);
test('debit parsing uses the payment rather than the bank balance and suggests a bucket', () => {
  const { draft } = parse(
    'INR 250.50 debited at Green Cafe on 2026-11-29. Avl bal INR 8,000. Ref 123456789.',
  );
  assert.equal(draft.amount, '250.50');
  assert.equal(draft.description, 'Green Cafe');
  assert.equal(draft.date, '2026-11-29');
  assert.equal(draft.bucketId, 'food');
  assert.equal(draft.notes, '');
});
test('quick notes support decimal money and make missing dates explicit', () => {
  const { draft, warnings } = parse('coffee 120');
  assert.equal(draft.description, 'coffee');
  assert.equal(draft.amount, '120');
  assert.ok(warnings.some((s) => s.includes('Today') || s.includes('Today'.toLowerCase())));
  assert.equal(parse('tea ₹25.50').draft.amount, '25.50');
});
test('credits, refunds, failed payments, pending requests and OTPs are not expenses', () => {
  for (const text of [
    'INR 500 credited',
    'Refund INR 500',
    'Payment INR 500 failed',
    'Payment INR 500 pending',
    'Request INR 500',
    'OTP 123456 for INR 500',
  ])
    assert.throws(() => parse(text));
});
test('ambiguous amounts, invalid decimal precision and currency mismatch require manual review', () => {
  for (const text of [
    'paid INR 100 and INR 50 fee',
    'coffee 1.234',
    'coffee 0',
    'coffee 99999999',
    'Card 1234 charged',
    'coffee 20 lunch 30',
  ])
    assert.throws(() => parse(text));
  assert.throws(() => parse('USD 30 paid at Cafe'));
  assert.equal(parse('USD 30 paid at Cafe', 'USD').draft.amount, '30');
});
test('invalid and future dates stay empty, and numeric dates disclose day-first interpretation', () => {
  assert.equal(parse('INR 20 debited at Cafe on 2026-02-30').draft.date, '');
  assert.equal(parse('INR 20 debited at Cafe on 2027-01-01').draft.date, '');
  const numeric = parse('INR 20 debited at Cafe on 29/11/26');
  assert.equal(numeric.draft.date, '2026-11-29');
  assert.ok(numeric.warnings.some((w) => w.includes('day/month/year')));
});
test('unknown merchants do not select an arbitrary or archived bucket', () => {
  assert.equal(parse('uber 100').draft.bucketId, '');
  assert.equal(parse('pencil 25').draft.bucketId, '');
});
test('balance-only messages, negative amounts and malformed separators cannot become expenses', () => {
  for (const text of [
    'Account balance INR 8000',
    'Card limit INR 50000',
    'coffee -120',
    'INR -120 debited',
    'INR 1,2,3 paid at Cafe',
    'INR 1 lakh paid at Shop',
  ])
    assert.throws(() => parse(text));
  assert.equal(parse('INR 1,00,000 paid at Laptop Shop').draft.amount, '100000');
});
test('message replay identifiers are stable per account without retaining the raw message', async () => {
  const a = await messageRequestId('INR 25 debited Ref 123456', 'one');
  assert.equal(a, await messageRequestId(' INR 25   debited Ref 123456 ', 'one'));
  assert.notEqual(a, await messageRequestId('INR 25 debited Ref 123456', 'two'));
  assert.match(a, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
});
