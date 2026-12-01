import { useState } from 'react';
import { MessageSquareText, ArrowDown } from 'lucide-react';
import { useAuth } from '../lib/context';
import { today } from '../lib/format';
import { message } from '../lib/api';
import { parseExpenseMessage, messageRequestId, type ExpenseDraft } from '../lib/expense-parser';
import type { Bucket } from '../lib/types';
import { Button, FormError } from './ui';
export function QuickExpense({
  buckets,
  onDraft,
}: {
  buckets: Bucket[];
  onDraft: (draft: ExpenseDraft) => void;
}) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <section className="quick-expense" aria-label="Quick expense entry">
      <div className="section-heading">
        <div>
          <h2>
            <MessageSquareText size={19} aria-hidden="true" /> Paste it. Review it.
          </h2>
          <p>A payment message or a quick note, such as “coffee 120”.</p>
        </div>
      </div>
      <label className="field">
        Message or short note
        <textarea
          rows={3}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setWarnings([]);
            setError('');
          }}
          maxLength={2000}
          placeholder="INR 250.00 debited at Green Cafe on 2026-11-29. Avl bal INR 8,000."
        />
      </label>
      <small className="quick-privacy">
        Parsed on this device. The original message is never uploaded or saved. Only the details you
        confirm become an expense.
      </small>
      <FormError>{error}</FormError>
      <Button
        type="button"
        variant="secondary"
        busy={busy}
        disabled={!text.trim()}
        onClick={async () => {
          setBusy(true);
          setError('');
          setWarnings([]);
          try {
            const parsed = parseExpenseMessage(
              text,
              user!.currency,
              today(user?.timezone),
              buckets,
            );
            // Only identifiable bank references support stable replay protection. Identical
            // everyday notes can represent distinct real purchases and get separate IDs.
            const hasReference =
              /\b(?:ref(?:erence)?(?:\s*no\.?)?|utr|txn(?:\s*id)?)[ .:#-]*[a-z0-9]{6,}/i.test(text);
            const requestId = hasReference
              ? await messageRequestId(text, user!.id)
              : crypto.randomUUID();
            onDraft({ ...parsed.draft, requestId });
            setWarnings(parsed.warnings);
          } catch (e) {
            setError(message(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Fill expense details <ArrowDown size={16} aria-hidden="true" />
      </Button>
      {!!warnings.length && (
        <div className="quick-review" role="status">
          <strong>Review the filled form below before saving.</strong>
          <ul>
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
