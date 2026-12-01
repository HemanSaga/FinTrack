import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, PiggyBank, ShieldCheck, Sparkles, Target, Wallet } from 'lucide-react';
import { PageHeader, MonthSelect } from '../components/layout';
import { Button, ErrorState, FormError, Loading, Modal, useToast } from '../components/ui';
import { MagicTiltCard } from '../components/MagicTiltCard';
import { useAuth, useMonth } from '../lib/context';
import { send, message, useFinanceMutation } from '../lib/api';
import { money, monthTitle } from '../lib/format';
import {
  minor,
  usePlanning,
  type PlanningContext,
  type PurchaseInput,
  type PurchaseEstimate,
} from '../lib/planning';

export default function PurchasePlanner() {
  const { month } = useMonth();
  const query = usePlanning(month);
  if (query.isPending) return <Loading />;
  if (query.error || !query.data)
    return <ErrorState text={message(query.error)} retry={() => void query.refetch()} />;
  return <Planner key={month} data={query.data} />;
}
function Planner({ data }: { data: PlanningContext }) {
  const { user } = useAuth();
  const currency = user?.currency;
  const queryClient = useQueryClient();
  const toast = useToast();
  const [income, setIncome] = useState(data.income ? String(data.income.amount / 100) : '');
  const [reserve, setReserve] = useState(String((data.income?.reserve || 0) / 100));
  const [incomeError, setIncomeError] = useState('');
  const [name, setName] = useState(data.goal?.name || '');
  const [price, setPrice] = useState(data.goal ? String(data.goal.price / 100) : '');
  const [saved, setSaved] = useState(String((data.goal?.savedAmount || 0) / 100));
  const [target, setTarget] = useState(data.goal?.targetMonth || data.monthKey);
  const [flexible, setFlexible] = useState<string[]>(data.goal?.flexibleBucketIds || []);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    estimate: PurchaseEstimate;
    input: PurchaseInput;
    fingerprint: string;
  }>();
  const [confirm, setConfirm] = useState(false);
  const [savedGoal, setSavedGoal] = useState(false);
  const fingerprint = JSON.stringify([
    name,
    price,
    saved,
    target,
    flexible,
    data.income,
    data.buckets,
  ]);
  const incomeSave = useFinanceMutation(
    (body: { monthKey: string; amount: number; reserve: number }) =>
      send('put', '/planning/income', body),
  );
  const preview = useMutation({
    mutationFn: (body: PurchaseInput) => send<PurchaseEstimate>('post', '/planning/preview', body),
  });
  const saveGoal = useMutation({
    mutationFn: (body: PurchaseInput) => send<PurchaseEstimate>('put', '/planning/purchase', body),
  });
  const apply = useFinanceMutation((items: { bucketId: string; amount: number }[]) =>
    send('put', '/budgets', { monthKey: data.monthKey, items }),
  );
  const incomeDirty = data.income
    ? income !== String(data.income.amount / 100) || reserve !== String(data.income.reserve / 100)
    : true;
  const canPreview = !!data.income && !incomeDirty;
  const estimate = result?.fingerprint === fingerprint && canPreview ? result.estimate : undefined;
  const input = (): PurchaseInput => ({
    monthKey: data.monthKey,
    name: name.trim(),
    price: minor(price, 'Product price', true),
    savedAmount: minor(saved, 'Already saved'),
    targetMonth: target,
    flexibleBucketIds: flexible,
  });
  return (
    <>
      <PageHeader
        eyebrow="A LITTLE PLANNING, MORE POSSIBILITY"
        title="Make room for your next thing."
        description="See what fits your income, then build a monthly plan to get there."
      >
        <MonthSelect />
      </PageHeader>
      <div className="purchase-intro">
        <MagicTiltCard className="purchase-hero" maxTilt={2}>
          <div className="purchase-hero-copy">
            <span className="eyebrow">
              <PiggyBank size={18} aria-hidden="true" /> AFTER YOUR MONTHLY PLAN
            </span>
            <strong>
              {data.surplus === null
                ? 'Start with your income'
                : money(Math.max(0, data.surplus), currency)}
            </strong>
            <p>
              {data.surplus === null
                ? 'Add take-home income or allowance and the amount you want to keep aside.'
                : data.surplus < 0
                  ? `Your current expenses and reserve exceed income by ${money(-data.surplus, currency)}.`
                  : 'Potential room for a purchase, after expenses and your chosen reserve.'}
            </p>
          </div>
        </MagicTiltCard>
        <div className="panel purchase-baseline">
          <h2>Your starting point</h2>
          <dl>
            <div>
              <dt>Planned expenses</dt>
              <dd>{money(data.plannedSpending, currency)}</dd>
            </div>
            <div>
              <dt>Reserve kept aside</dt>
              <dd>{money(data.income?.reserve || 0, currency)}</dd>
            </div>
            <div>
              <dt>Recorded income average</dt>
              <dd>
                {data.averageIncome === null
                  ? 'No history yet'
                  : money(data.averageIncome, currency)}
              </dd>
            </div>
          </dl>
          <p>
            Average uses {data.incomeHistory.length} recorded income month(s) in the last three
            completed months. Missing income months are excluded.
          </p>
        </div>
      </div>
      <div className="purchase-workspace">
        <div className="purchase-inputs">
          <section className="panel purchase-section">
            <div className="purchase-section-title">
              <Wallet size={22} aria-hidden="true" />
              <div>
                <h2>1. Income & breathing room</h2>
                <p>{monthTitle(data.monthKey)}</p>
              </div>
            </div>
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                setIncomeError('');
                try {
                  const amount = minor(income, 'Monthly income'),
                    held = minor(reserve, 'Reserve');
                  await incomeSave.mutateAsync({ monthKey: data.monthKey, amount, reserve: held });
                  setIncome(String(amount / 100));
                  setReserve(String(held / 100));
                  setResult(undefined);
                  toast('Monthly income and reserve saved.');
                } catch (e) {
                  setIncomeError(message(e));
                }
              }}
            >
              <label className="field">
                Take-home income ({currency})
                <input
                  value={income}
                  onChange={(e) => setIncome(e.target.value)}
                  inputMode="decimal"
                  placeholder="Salary, allowance and other income"
                  required
                />
                <small>
                  Total for this month, after deductions. This is not your bank balance.
                </small>
              </label>
              <label className="field">
                Keep aside each month ({currency})
                <input
                  value={reserve}
                  onChange={(e) => setReserve(e.target.value)}
                  inputMode="decimal"
                  required
                />
                <small>Your reserve and other commitments outside the expense buckets.</small>
              </label>
              <FormError>{incomeError}</FormError>
              <Button type="submit" busy={incomeSave.isPending}>
                Save income <Check size={16} aria-hidden="true" />
              </Button>
            </form>
          </section>
          <section className="panel purchase-section">
            <div className="purchase-section-title">
              <Target size={22} aria-hidden="true" />
              <div>
                <h2>2. Something to work towards</h2>
                <p>One focus purchase for this month.</p>
              </div>
            </div>
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                setError('');
                setSavedGoal(false);
                try {
                  const body = input();
                  const result = await preview.mutateAsync(body);
                  setResult({ estimate: result, input: body, fingerprint });
                } catch (e) {
                  setError(message(e));
                }
              }}
            >
              <label className="field">
                What would you like to buy?
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. A new laptop"
                  minLength={2}
                  maxLength={100}
                  required
                />
              </label>
              <div className="form-grid">
                <label className="field">
                  Product price ({currency})
                  <input
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    inputMode="decimal"
                    placeholder="0.00"
                    required
                  />
                </label>
                <label className="field">
                  Already saved ({currency})
                  <input
                    value={saved}
                    onChange={(e) => setSaved(e.target.value)}
                    inputMode="decimal"
                    required
                  />
                </label>
              </div>
              <p className="purchase-help">
                Already saved means money specifically set aside for this product, separate from
                this month’s income and reserve.
              </p>
              <label className="field">
                Target purchase month
                <input
                  type="month"
                  value={target}
                  min={data.monthKey}
                  max="2100-12"
                  onChange={(e) => setTarget(e.target.value)}
                  required
                />
                <small>Choose up to five years, including the selected month.</small>
              </label>
              <fieldset className="flexible-buckets">
                <legend>Where could you spend less?</legend>
                <p>
                  Everything stays protected unless you select it. Recorded expenses can never be
                  cut.
                </p>
                <div>
                  {data.buckets
                    .filter((b) => !b.isArchived)
                    .map((b) => (
                      <label key={b.id}>
                        <input
                          type="checkbox"
                          checked={flexible.includes(b.id)}
                          onChange={(e) =>
                            setFlexible((ids) =>
                              e.target.checked ? [...ids, b.id] : ids.filter((id) => id !== b.id),
                            )
                          }
                        />
                        <span>
                          {b.name}
                          <small>{money(b.baseline, currency)} planned</small>
                        </span>
                      </label>
                    ))}
                </div>
              </fieldset>
              {!canPreview && (
                <p className="purchase-notice">
                  Save your income and reserve above before calculating.
                </p>
              )}
              <FormError>{error}</FormError>
              <Button
                id="calculate-purchase"
                type="submit"
                busy={preview.isPending}
                disabled={!canPreview}
              >
                Calculate my plan <Sparkles size={16} aria-hidden="true" />
              </Button>
            </form>
          </section>
        </div>
        <section className="panel purchase-section purchase-results" aria-label="Purchase estimate">
          {!estimate ? (
            <div className="purchase-empty">
              <span className="feature-icon">
                <PiggyBank size={32} aria-hidden="true" />
              </span>
              <h2>{result ? 'Your inputs changed.' : 'A clear path to your purchase.'}</h2>
              <p>
                {result
                  ? 'Calculate again to see an up-to-date plan.'
                  : 'Add your income and product details to see the monthly amount to set aside and a suggested spending plan.'}
              </p>
              <div className="purchase-principles">
                <p>
                  <ShieldCheck size={18} aria-hidden="true" /> Your reserve stays protected.
                </p>
                <p>
                  <Check size={18} aria-hidden="true" /> You choose which expenses can change.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div
                className={`purchase-verdict ${estimate.targetReachable ? 'fits' : 'needs-work'}`}
                role="status"
              >
                <span className="eyebrow">
                  {estimate.coveredThisMonth
                    ? 'WITHIN THIS MONTH’S PLAN'
                    : estimate.targetReachable
                      ? 'A PATH TO YOUR TARGET'
                      : 'THE TARGET NEEDS MORE ROOM'}
                </span>
                <h2>
                  {estimate.coveredThisMonth
                    ? `${estimate.name} fits this month’s estimate.`
                    : estimate.targetReachable
                      ? `Plan for ${monthTitle(target)}.`
                      : 'Adjust the date, price or flexible spending.'}
                </h2>
                <p>
                  {estimate.coveredThisMonth
                    ? 'This is based on the full month’s income and recorded plans, not cash available today.'
                    : estimate.targetReachable
                      ? `Set aside ${money(estimate.monthlySaving, currency)} each month under these assumptions.`
                      : `The target needs ${money(estimate.shortfall, currency)} more per month.${estimate.expenseShortfall ? ` Expenses and reserve also exceed income by ${money(estimate.expenseShortfall, currency)}.` : ''}`}
                </p>
              </div>
              <dl className="purchase-numbers">
                <div>
                  <dt>Still to save</dt>
                  <dd>{money(estimate.remaining, currency)}</dd>
                </div>
                <div>
                  <dt>Needed each month</dt>
                  <dd>{money(estimate.requiredMonthly, currency)}</dd>
                </div>
                <div>
                  <dt>Room after adjustments</dt>
                  <dd>{money(estimate.availableAfter, currency)}</dd>
                </div>
              </dl>
              {data.plannedSpending === 0 && (
                <p className="purchase-notice">
                  Your expense baseline is zero. Add or review your monthly expenses before relying
                  on this estimate.
                </p>
              )}
              {!estimate.targetReachable && (
                <p className="purchase-notice">
                  {estimate.projectedMonth && !estimate.expenseShortfall
                    ? `At this pace, the estimate reaches the price in ${monthTitle(estimate.projectedMonth)}.`
                    : 'There is no feasible purchase date within this five-year estimate. Review income and essential expenses first.'}
                </p>
              )}
              <div className="section-heading">
                <div>
                  <h2>Your monthly expenditure plan</h2>
                  <p>
                    {money(estimate.totalReduction, currency)} less across selected flexible
                    buckets.
                  </p>
                </div>
              </div>
              <div className="purchase-table-wrap">
                <table className="purchase-table">
                  <caption className="sr-only">
                    Proposed bucket budgets for {monthTitle(data.monthKey)}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Bucket</th>
                      <th scope="col">Before</th>
                      <th scope="col">Proposed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {estimate.rows.map((row) => (
                      <tr key={row.bucketId}>
                        <th scope="row">
                          {row.name}
                          <small>
                            {row.flexible ? 'Flexible' : 'Protected'}
                            {row.isArchived ? ' · Archived' : ''}
                          </small>
                        </th>
                        <td>{money(row.baseline, currency)}</td>
                        <td>
                          {money(row.proposed, currency)}
                          {row.reduction > 0 && (
                            <small>Reduce {money(row.reduction, currency)}</small>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">Total expenses</th>
                      <td>{money(data.plannedSpending, currency)}</td>
                      <td>{money(estimate.plannedSpending, currency)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <details className="purchase-details">
                <summary>Savings schedule ({estimate.schedule.length} months)</summary>
                <p>
                  Amounts are planned contributions. No money is transferred or marked as saved
                  automatically.
                </p>
                <ol className="purchase-timeline">
                  {estimate.schedule.map((row) => (
                    <li key={row.monthKey}>
                      <span>{monthTitle(row.monthKey)}</span>
                      <strong>+ {money(row.contribution, currency)}</strong>
                      <small>{money(row.totalSaved, currency)} planned total</small>
                    </li>
                  ))}
                </ol>
              </details>
              <details className="purchase-details">
                <summary>How this estimate works</summary>
                <ul>
                  {estimate.assumptions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                <p>
                  {data.recordedHistoryMonths}/3 history months contain expenses. Check unplanned
                  buckets, particularly if you have only recently started tracking.
                </p>
              </details>
              <div className="purchase-result-actions">
                <Button
                  busy={saveGoal.isPending}
                  disabled={savedGoal}
                  onClick={async () => {
                    setError('');
                    try {
                      await saveGoal.mutateAsync(result!.input);
                      setSavedGoal(true);
                      await queryClient.invalidateQueries({
                        queryKey: ['finance', 'planning', data.monthKey],
                      });
                      toast('Purchase goal saved for this month.');
                    } catch (e) {
                      setError(message(e));
                    }
                  }}
                >
                  {savedGoal
                    ? 'Goal saved'
                    : data.goal
                      ? 'Update saved goal'
                      : 'Save purchase goal'}{' '}
                  <Check size={16} aria-hidden="true" />
                </Button>
                <Button
                  variant="secondary"
                  disabled={!estimate.targetReachable || !estimate.rows.some((r) => !r.isArchived)}
                  onClick={() => setConfirm(true)}
                >
                  Use proposed budgets <ArrowRight size={16} aria-hidden="true" />
                </Button>
              </div>
              <p className="purchase-help">
                Saving a goal does not change your bucket budgets. “Use proposed budgets” updates
                only {monthTitle(data.monthKey)} after your review.
              </p>
            </>
          )}
        </section>
      </div>
      <Modal
        open={confirm && !!estimate}
        onOpenChange={(open) => {
          if (!apply.isPending) setConfirm(open);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById('calculate-purchase')?.focus({ preventScroll: true });
        }}
        title="Use this month’s proposed budgets?"
        description={`This replaces active bucket limits for ${monthTitle(data.monthKey)}. Other months and recorded expenses stay unchanged.`}
      >
        <div className="stack">
          <p>
            Planned expenses: <strong>{money(estimate?.plannedSpending || 0, currency)}</strong>.
            Your product savings remain a separate plan.
          </p>
          <FormError>{apply.error && message(apply.error)}</FormError>
          <Button
            busy={apply.isPending}
            onClick={async () => {
              if (!estimate) return;
              try {
                await apply.mutateAsync(
                  estimate.rows
                    .filter((r) => !r.isArchived)
                    .map((r) => ({ bucketId: r.bucketId, amount: r.proposed })),
                );
                setConfirm(false);
                setResult(undefined);
                toast('Monthly bucket budgets updated.');
              } catch {
                /* Inline error. */
              }
            }}
          >
            Apply monthly budgets
          </Button>
        </div>
      </Modal>
      <p className="purchase-bottom">
        For everyday spending,{' '}
        <Link to="/add-expense">
          paste a payment message into quick expense entry{' '}
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
        .
      </p>
    </>
  );
}
