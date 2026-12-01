import { fromZonedTime } from 'date-fns-tz';
import { Transaction, type UserDocument } from '../models/index.js';
import { monthRange, currentDate, daysInMonth } from '../utils/core.js';
import { bucketViews } from './finance.js';

// A small, dependency-free spending model.
// Daily totals are fitted with recency-weighted ridge regression on weekday indicators and a
// gentle trend, so weekly rhythms (weekend outings, a Monday commute pass) carry into the forecast.
const LOOKBACK_DAYS = 120;
const MIN_TRAINING_DAYS = 14;
const HALF_LIFE_DAYS = 28;
const RIDGE_LAMBDA = 0.5;
const MIN_PACE_DAYS = 7;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Forecasts are estimates, so they are reported in whole currency units (100 minor units).
const whole = (minor: number) => Math.round(minor / 100) * 100;

export interface DailyTotal {
  day: string;
  spent: number;
}
export interface SpendingModel {
  predict: (day: string) => number;
  dailyDeviation: number;
  trainingDays: number;
}

export function addDays(day: string, offset: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
export const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const dayDistance = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

function quantile(values: number[], q: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
// Solves A·x = b with Gaussian elimination and partial pivoting. A is small (8×8).
function solve(matrix: number[][], vector: number[]) {
  const n = vector.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++)
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    if (Math.abs(a[col][col]) < 1e-12) continue;
    for (let row = col + 1; row < n; row++) {
      const factor = a[row][col] / a[col][col];
      for (let k = col; k <= n; k++) a[row][k] -= factor * a[col][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    if (Math.abs(a[row][row]) < 1e-12) continue;
    let sum = a[row][n];
    for (let k = row + 1; k < n; k++) sum -= a[row][k] * x[k];
    x[row] = sum / a[row][row];
  }
  return x;
}

/**
 * Fits the model to consecutive daily totals (zero-spend days included), oldest first.
 * Returns null when there is too little history to learn a weekly pattern.
 */
export function fitSpendingModel(history: DailyTotal[]): SpendingModel | null {
  if (history.length < MIN_TRAINING_DAYS) return null;
  const last = history.at(-1)!.day;
  // One unusually large purchase (rent, a laptop) should not be repeated every remaining day.
  const cap = Math.max(
    quantile(
      history.filter((d) => d.spent > 0).map((d) => d.spent),
      0.95,
    ),
    1,
  );
  const features = (day: string) => {
    const dow = weekday(day);
    // Intercept, Monday–Saturday indicators (Sunday is the baseline), trend per 30 days.
    return [1, ...[1, 2, 3, 4, 5, 6].map((d) => (dow === d ? 1 : 0)), dayDistance(last, day) / 30];
  };
  const size = 8;
  const xtwx = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const xtwy = new Array<number>(size).fill(0);
  const rows = history.map((point) => {
    const x = features(point.day);
    const y = Math.min(point.spent, cap);
    const w = 0.5 ** (dayDistance(point.day, last) / HALF_LIFE_DAYS);
    for (let i = 0; i < size; i++) {
      xtwy[i] += w * x[i] * y;
      for (let j = 0; j < size; j++) xtwx[i][j] += w * x[i] * x[j];
    }
    return { x, y, w };
  });
  // Scale the penalty to the total weight so it behaves the same for short and long histories.
  const totalWeight = rows.reduce((s, r) => s + r.w, 0);
  for (let i = 1; i < size; i++) xtwx[i][i] += RIDGE_LAMBDA * totalWeight * 0.05;
  const beta = solve(xtwx, xtwy);
  const raw = (x: number[]) => x.reduce((s, v, i) => s + v * beta[i], 0);
  const variance =
    rows.reduce((s, r) => s + r.w * (r.y - Math.max(0, raw(r.x))) ** 2, 0) / totalWeight;
  return {
    predict: (day) => Math.max(0, raw(features(day))),
    dailyDeviation: Math.sqrt(variance),
    trainingDays: history.length,
  };
}

// Abramowitz–Stegun approximation of the standard normal CDF.
function normalCdf(z: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

export interface ForecastInput {
  month: string;
  today: string;
  budget: number;
  daily: DailyTotal[];
}

/** Builds the month forecast from consecutive daily totals that end on the last day of `month`. */
export function buildForecast({ month, today, budget, daily }: ForecastInput) {
  const totalDays = daysInMonth(month);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(totalDays).padStart(2, '0')}`;
  const period = monthEnd < today ? 'past' : monthStart > today ? 'future' : 'current';
  const byDay = new Map(daily.map((d) => [d.day, d.spent]));
  const days = Array.from({ length: totalDays }, (_, i) => addDays(monthStart, i));
  const observedUntil = period === 'past' ? monthEnd : period === 'current' ? today : null;
  const spentToDate = days
    .filter((d) => observedUntil && d <= observedUntil)
    .reduce((s, d) => s + (byDay.get(d) || 0), 0);
  const elapsedDays = observedUntil ? dayDistance(monthStart, observedUntil) + 1 : 0;

  // Learn from complete days only: today is still in progress.
  const trainingEnd = period === 'future' ? addDays(monthStart, -1) : addDays(today, -1);
  const firstRecorded = daily.find((d) => d.spent > 0)?.day;
  const history = firstRecorded
    ? daily.filter((d) => d.day >= firstRecorded && d.day <= trainingEnd)
    : [];
  const model = period === 'past' ? null : fitSpendingModel(history);

  const lastWeek = Array.from({ length: 7 }, (_, i) => byDay.get(addDays(today, -i)) || 0).reduce(
    (s, v) => s + v,
    0,
  );
  const daysAfterToday = period === 'current' ? totalDays - elapsedDays : 0;
  // A month-to-date average is only meaningful after a week; before that one rent payment
  // would be multiplied across the whole month.
  const baselines = {
    dailyPace: elapsedDays >= MIN_PACE_DAYS ? whole((spentToDate / elapsedDays) * totalDays) : null,
    weeklyPace: period === 'current' ? whole(spentToDate + (lastWeek / 7) * daysAfterToday) : null,
  };

  let predicted: number | null = spentToDate;
  let deviation = 0;
  let method: 'actual' | 'model' | 'pace' | 'none' = 'actual';
  const expected = new Map<string, number>();
  if (period !== 'past') {
    if (model) {
      method = 'model';
      for (const day of days) {
        if (observedUntil && day < observedUntil) continue;
        const value = model.predict(day);
        // Whatever is already recorded today counts towards today's expected total.
        expected.set(day, day === today ? Math.max(0, value - (byDay.get(day) || 0)) : value);
      }
      const futureDays = expected.size;
      predicted = spentToDate + [...expected.values()].reduce((s, v) => s + v, 0);
      deviation = model.dailyDeviation * Math.sqrt(futureDays);
    } else if (period === 'current' && elapsedDays) {
      method = 'pace';
      const rate = spentToDate / elapsedDays;
      for (const day of days) if (day > today) expected.set(day, rate);
      predicted = rate * totalDays;
      const recorded = days.filter((d) => d <= today).map((d) => byDay.get(d) || 0);
      if (recorded.length >= 3) {
        const mean = recorded.reduce((s, v) => s + v, 0) / recorded.length;
        const sd = Math.sqrt(recorded.reduce((s, v) => s + (v - mean) ** 2, 0) / recorded.length);
        deviation = sd * Math.sqrt(daysAfterToday);
      }
    } else {
      method = 'none';
      predicted = null;
    }
  }

  const rounded = predicted === null ? null : whole(predicted);
  const range =
    rounded === null
      ? null
      : {
          low: Math.max(spentToDate, whole(rounded - 1.28 * deviation)),
          high: whole(rounded + 1.28 * deviation),
        };
  const overBudgetChance =
    !budget || rounded === null
      ? null
      : spentToDate > budget
        ? 1
        : deviation > 0
          ? 1 - normalCdf((budget - rounded) / deviation)
          : rounded > budget
            ? 1
            : 0;

  // Cumulative series for charting: the forecast line starts where the recorded line ends.
  let running = 0;
  let projected = 0;
  const path = days.map((day) => {
    const observed = observedUntil !== null && day <= observedUntil;
    if (observed) running += byDay.get(day) || 0;
    const anchor = day === observedUntil && expected.size > 0;
    if (anchor) projected = running;
    if (expected.has(day)) projected += expected.get(day)!;
    return {
      day,
      actual: observed ? running : null,
      forecast: anchor || expected.has(day) ? whole(projected) : null,
    };
  });
  const nextWeekStart = addDays(trainingEnd, 1);

  return {
    monthKey: month,
    period,
    method,
    budget,
    spentToDate,
    predictedTotal: rounded,
    range,
    overBudgetChance,
    projectedOverBy: rounded !== null && budget ? Math.max(0, rounded - budget) : null,
    baselines,
    trainingDays: model?.trainingDays ?? 0,
    // Expected spend for each weekday of the coming week, Monday first.
    weekdayPattern: model
      ? [1, 2, 3, 4, 5, 6, 0].map((dow) => {
          const day = addDays(nextWeekStart, (dow - weekday(nextWeekStart) + 7) % 7);
          return { weekday: WEEKDAYS[dow], expected: whole(model.predict(day)) };
        })
      : [],
    path,
  };
}

export async function monthForecast(user: UserDocument, month: string) {
  const range = monthRange(month, user.timezone);
  const monthEnd = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  const firstDay = addDays(`${month}-01`, -LOOKBACK_DAYS);
  const [rows, buckets] = await Promise.all([
    Transaction.aggregate<{ _id: string; spent: number }>([
      {
        $match: {
          userId: user._id,
          transactionDate: {
            $gte: fromZonedTime(`${firstDay}T00:00:00`, user.timezone),
            $lt: range.end,
          },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: {
              date: '$transactionDate',
              format: '%Y-%m-%d',
              timezone: user.timezone,
            },
          },
          spent: { $sum: '$amount' },
        },
      },
    ]),
    bucketViews(user, month),
  ]);
  const totals = new Map(rows.map((r) => [r._id, r.spent]));
  const daily = Array.from({ length: dayDistance(firstDay, monthEnd) + 1 }, (_, i) => {
    const day = addDays(firstDay, i);
    return { day, spent: totals.get(day) || 0 };
  });
  return buildForecast({
    month,
    today: currentDate(user.timezone),
    budget: buckets.reduce((s, b) => s + b.budget, 0),
    daily,
  });
}
