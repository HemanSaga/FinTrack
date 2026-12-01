import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  weekday,
  fitSpendingModel,
  buildForecast,
  type DailyTotal,
} from '../src/services/forecast.js';

// Consecutive daily totals from `start`, `count` days long.
const series = (start: string, count: number, amount: (day: string, i: number) => number) =>
  Array.from({ length: count }, (_, i): DailyTotal => {
    const day = addDays(start, i);
    return { day, spent: amount(day, i) };
  });

test('the model needs two weeks of history', () => {
  assert.equal(fitSpendingModel(series('2026-11-01', 10, () => 1000)), null);
  assert.ok(fitSpendingModel(series('2026-11-01', 14, () => 1000)));
});

test('the model learns a steady daily rate', () => {
  const model = fitSpendingModel(series('2026-08-01', 90, () => 50000))!;
  assert.ok(Math.abs(model.predict('2026-11-02') - 50000) < 1500);
  assert.ok(model.dailyDeviation < 1000);
});

test('the model learns a weekend-heavy weekly rhythm', () => {
  const weekendHeavy = (day: string) => ([0, 6].includes(weekday(day)) ? 200000 : 20000);
  const model = fitSpendingModel(series('2026-08-01', 90, weekendHeavy))!;
  const saturday = '2026-11-07';
  const wednesday = '2026-11-04';
  assert.equal(weekday(saturday), 6);
  assert.ok(model.predict(saturday) > 150000, `saturday ${model.predict(saturday)}`);
  assert.ok(model.predict(wednesday) < 50000, `wednesday ${model.predict(wednesday)}`);
});

test('a one-off large purchase is not repeated across the forecast', () => {
  const withRent = series('2026-08-01', 90, (_d, i) => (i % 30 === 0 ? 2_500_000 : 30000));
  const model = fitSpendingModel(withRent)!;
  assert.ok(model.predict('2026-11-10') < 60000, `predicted ${model.predict('2026-11-10')}`);
  assert.ok(model.predict('2026-11-10') >= 0);
});

test('current month forecast combines recorded spending with the model', () => {
  const daily = series('2026-08-03', 120, () => 100000); // through 2026-11-30
  const result = buildForecast({ month: '2026-11', today: '2026-11-10', budget: 2_500_000, daily });
  assert.equal(result.period, 'current');
  assert.equal(result.method, 'model');
  assert.equal(result.spentToDate, 1_000_000);
  // Ten recorded days plus twenty forecast days at roughly the same rate.
  assert.ok(Math.abs(result.predictedTotal! - 3_000_000) < 60000, `${result.predictedTotal}`);
  assert.equal(result.baselines.dailyPace, 3_000_000);
  assert.equal(result.baselines.weeklyPace, 3_000_000);
  assert.ok(result.overBudgetChance! > 0.9);
  assert.ok(
    result.range!.low <= result.predictedTotal! && result.predictedTotal! <= result.range!.high,
  );
  assert.equal(result.path.length, 30);
  assert.equal(result.path[9].actual, 1_000_000);
  assert.equal(result.path[10].actual, null);
  assert.equal(result.path.at(-1)!.forecast, result.predictedTotal);
  assert.equal(result.weekdayPattern.length, 7);
  assert.equal(result.weekdayPattern[0].weekday, 'Mon');
});

test('a new account falls back to the daily pace', () => {
  const daily = [
    ...series('2026-08-03', 100, () => 0),
    ...series('2026-11-11', 20, (_d, i) => (i < 5 ? 40000 : 0)),
  ];
  const result = buildForecast({ month: '2026-11', today: '2026-11-15', budget: 0, daily });
  assert.equal(result.method, 'pace');
  assert.equal(result.spentToDate, 200000);
  assert.equal(result.predictedTotal, 400000);
  assert.equal(result.baselines.dailyPace, 400000);
  assert.equal(result.overBudgetChance, null);
});

test('past months report actual spending and no forecast', () => {
  const daily = series('2026-06-03', 120, () => 1000);
  const result = buildForecast({ month: '2026-09', today: '2026-11-15', budget: 50000, daily });
  assert.equal(result.method, 'actual');
  assert.equal(result.predictedTotal, 30000);
  assert.equal(result.overBudgetChance, 0);
  assert.ok(result.path.every((p) => p.forecast === null));
});

test('spending already over budget means the chance of going over is certain', () => {
  const daily = series('2026-08-03', 120, () => 100000);
  const result = buildForecast({ month: '2026-11', today: '2026-11-10', budget: 500000, daily });
  assert.equal(result.overBudgetChance, 1);
  assert.ok(result.projectedOverBy! > 0);
});

test('the month-to-date average is withheld during the first week', () => {
  const daily = series('2026-08-03', 120, (day) => (day === '2026-11-01' ? 2_500_000 : 30000));
  const result = buildForecast({ month: '2026-11', today: '2026-11-03', budget: 0, daily });
  assert.equal(result.baselines.dailyPace, null);
  assert.notEqual(result.baselines.weeklyPace, null);
  assert.ok(result.predictedTotal! < 2_500_000 + 30 * 60000, `${result.predictedTotal}`);
  assert.ok(
    [result.predictedTotal!, ...result.path.map((p) => p.forecast ?? 0)].every(
      (v) => v % 100 === 0,
    ),
  );
});
