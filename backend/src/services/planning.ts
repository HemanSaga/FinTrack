import { Types } from 'mongoose';
import {
  Bucket,
  BucketBudget,
  MonthlyIncome,
  PurchasePlan,
  Transaction,
  type UserDocument,
} from '../models/index.js';
import { ApiError, currentMonth, monthRange, shiftMonth } from '../utils/core.js';
import { bucketViews } from './finance.js';
import type { PurchasePlanInput } from '../validators/index.js';

export async function planningContext(user: UserDocument, monthKey: string) {
  const historyEnd = shiftMonth(
    monthKey < currentMonth(user.timezone) ? monthKey : currentMonth(user.timezone),
    -1,
  );
  const historyStart = shiftMonth(historyEnd, -2);
  const range = {
    start: monthRange(historyStart, user.timezone).start,
    end: monthRange(historyEnd, user.timezone).end,
  };
  const [income, views, assigned, history, incomes, savedPlan] = await Promise.all([
    MonthlyIncome.findOne({ userId: user._id, monthKey }).lean(),
    bucketViews(user, monthKey),
    BucketBudget.find({ userId: user._id, monthKey }).lean(),
    Transaction.aggregate<{ _id: { bucketId: Types.ObjectId; month: string }; amount: number }>([
      { $match: { userId: user._id, transactionDate: { $gte: range.start, $lt: range.end } } },
      {
        $group: {
          _id: {
            bucketId: '$bucketId',
            month: {
              $dateToString: { date: '$transactionDate', format: '%Y-%m', timezone: user.timezone },
            },
          },
          amount: { $sum: '$amount' },
        },
      },
    ]),
    MonthlyIncome.find({ userId: user._id, monthKey: { $gte: historyStart, $lte: historyEnd } })
      .sort({ monthKey: 1 })
      .lean(),
    PurchasePlan.findOne({ userId: user._id, monthKey }).lean(),
  ]);
  const budgetIds = new Set(assigned.map((b) => String(b.bucketId)));
  const averages = new Map<string, number>();
  for (const h of history)
    averages.set(String(h._id.bucketId), (averages.get(String(h._id.bucketId)) || 0) + h.amount);
  const buckets = views
    .filter((b) => !b.isArchived || b.spent || b.budget)
    .map((b) => {
      const historicalAverage = Math.round((averages.get(b.id) || 0) / 3);
      const source = budgetIds.has(b.id) ? ('budget' as const) : ('history' as const);
      const baseline = Math.max(
        b.spent,
        budgetIds.has(b.id) || b.isArchived ? b.budget : historicalAverage,
      );
      return { ...b, historicalAverage, baseline, source };
    });
  const plannedSpending = buckets.reduce((s, b) => s + b.baseline, 0);
  const incomeHistory = incomes.map((i) => ({ monthKey: i.monthKey, amount: i.amount }));
  const goal = savedPlan
    ? {
        monthKey: savedPlan.monthKey,
        name: savedPlan.name,
        price: savedPlan.price,
        savedAmount: savedPlan.savedAmount,
        targetMonth: savedPlan.targetMonth,
        flexibleBucketIds: savedPlan.flexibleBucketIds
          .map(String)
          .filter((id) => buckets.some((b) => b.id === id && !b.isArchived)),
      }
    : null;
  return {
    monthKey,
    income: income ? { amount: income.amount, reserve: income.reserve } : null,
    buckets,
    plannedSpending,
    surplus: income ? income.amount - income.reserve - plannedSpending : null,
    incomeHistory,
    averageIncome: incomes.length
      ? Math.round(incomes.reduce((s, i) => s + i.amount, 0) / incomes.length)
      : null,
    historyStart,
    historyEnd,
    recordedHistoryMonths: new Set(history.map((h) => h._id.month)).size,
    goal,
  };
}

export function calculatePurchase(
  context: Awaited<ReturnType<typeof planningContext>>,
  input: PurchasePlanInput,
) {
  if (!context.income)
    throw new ApiError(
      422,
      'Save this month’s income and reserve before estimating a purchase.',
      'INCOME_REQUIRED',
    );
  const monthIndex = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5));
  const months = monthIndex(input.targetMonth) - monthIndex(input.monthKey) + 1;
  const remaining = input.price - input.savedAmount;
  const requiredMonthly = Math.ceil(remaining / months);
  const availableBefore = Math.max(
    0,
    context.income.amount - context.income.reserve - context.plannedSpending,
  );
  const flexible = new Set(input.flexibleBucketIds.map((id) => id.toLowerCase()));
  const rows = context.buckets.map((b) => ({
    bucketId: b.id,
    name: b.name,
    isArchived: b.isArchived,
    spent: b.spent,
    baseline: b.baseline,
    proposed: b.baseline,
    flexible: !b.isArchived && flexible.has(b.id),
    reduction: 0,
  }));
  const reducible = rows.map((b) => (b.flexible ? b.baseline - b.spent : 0));
  const capacity = reducible.reduce((s, n) => s + n, 0);
  const needed = Math.max(
    0,
    context.plannedSpending + context.income.reserve + requiredMonthly - context.income.amount,
  );
  const toCut = Math.min(capacity, needed);
  // Exact integer allocation. BigInt avoids rounding errors in large proportional products.
  const cuts = reducible.map((n) =>
    capacity ? Number((BigInt(toCut) * BigInt(n)) / BigInt(capacity)) : 0,
  );
  let remainder = toCut - cuts.reduce((s, n) => s + n, 0);
  for (let i = 0; i < rows.length && remainder; i++)
    if (cuts[i] < reducible[i]) {
      cuts[i]++;
      remainder--;
    }
  rows.forEach((r, i) => {
    r.reduction = cuts[i];
    r.proposed -= cuts[i];
  });
  const plannedSpending = rows.reduce((s, b) => s + b.proposed, 0);
  const availableAfter = Math.max(
    0,
    context.income.amount - context.income.reserve - plannedSpending,
  );
  const monthlySaving = Math.min(requiredMonthly, availableAfter);
  const shortfall = Math.max(0, requiredMonthly - availableAfter);
  const expenseShortfall = Math.max(
    0,
    plannedSpending + context.income.reserve - context.income.amount,
  );
  const monthsNeeded =
    remaining === 0 ? 0 : availableAfter ? Math.ceil(remaining / availableAfter) : null;
  const candidateMonth =
    monthsNeeded !== null && monthsNeeded <= 60
      ? shiftMonth(input.monthKey, Math.max(0, monthsNeeded - 1))
      : null;
  const projectedMonth = candidateMonth && candidateMonth <= '2100-12' ? candidateMonth : null;
  const schedule = Array.from({ length: months }, (_, i) => {
    const before = Math.min(remaining, monthlySaving * i);
    const contribution = Math.min(monthlySaving, remaining - before);
    return {
      monthKey: shiftMonth(input.monthKey, i),
      contribution,
      totalSaved: input.savedAmount + before + contribution,
    };
  });
  return {
    name: input.name,
    price: input.price,
    remaining,
    requiredMonthly,
    monthlySaving,
    shortfall,
    expenseShortfall,
    availableBefore,
    availableAfter,
    plannedSpending,
    totalReduction: toCut,
    coveredThisMonth: remaining <= availableBefore && expenseShortfall === 0,
    targetReachable: shortfall === 0 && expenseShortfall === 0,
    monthsNeeded,
    projectedMonth,
    rows,
    schedule,
    assumptions: [
      'Income is the amount you entered for the whole selected month, not your current bank balance.',
      'Existing budgets take priority. Unplanned buckets use a three-month recorded spending average, with missing months treated as zero.',
      'Money already saved for this product must be separate from this month’s income and your reserve.',
      'Future months assume the same income, reserve and proposed expenses. Price changes and unrecorded expenses are not predicted.',
      'One focus purchase per month. Savings are a plan, not an automatic transfer or a guarantee.',
    ],
  };
}

export async function previewPurchase(user: UserDocument, input: PurchasePlanInput) {
  const owned = await Bucket.countDocuments({
    userId: user._id,
    isArchived: false,
    _id: { $in: input.flexibleBucketIds },
  });
  if (owned !== input.flexibleBucketIds.length)
    throw new ApiError(404, 'A selected flexible bucket is unavailable. Refresh and choose again.');
  const context = await planningContext(user, input.monthKey);
  return calculatePurchase(context, input);
}
