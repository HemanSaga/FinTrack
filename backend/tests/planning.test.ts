import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { app } from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { MonthlyIncome, PurchasePlan } from '../src/models/index.js';

const databaseName = `fintrack_test_${randomUUID().replaceAll('-', '')}`;
const owner = request.agent(app),
  other = request.agent(app);
let food = '',
  shopping = '',
  rent = '',
  foreign = '';
const plan = (overrides: Record<string, unknown> = {}) => ({
  monthKey: '2025-11',
  name: 'Laptop',
  price: 6000000,
  savedAmount: 1200000,
  targetMonth: '2026-02',
  flexibleBucketIds: [shopping],
  ...overrides,
});
before(async () => {
  await connectDatabase(`mongodb://127.0.0.1:27017/${databaseName}`);
  await owner
    .post('/api/v1/auth/register')
    .send({
      name: 'Planner Owner',
      email: 'planner@example.test',
      password: 'Planner-password-123',
    })
    .expect(201);
  await other
    .post('/api/v1/auth/register')
    .send({ name: 'Other Planner', email: 'other@example.test', password: 'Planner-password-123' })
    .expect(201);
  const buckets = (await owner.get('/api/v1/buckets?month=2025-11')).body.data;
  food = buckets.find((b: { name: string }) => b.name === 'Food').id;
  shopping = buckets.find((b: { name: string }) => b.name === 'Shopping').id;
  rent = buckets.find((b: { name: string }) => b.name === 'Rent').id;
  foreign = (await other.get('/api/v1/buckets?month=2025-11')).body.data[0].id;
  await owner
    .put('/api/v1/budgets')
    .send({
      monthKey: '2025-11',
      items: [
        { bucketId: food, amount: 1000000 },
        { bucketId: rent, amount: 1500000 },
        { bucketId: shopping, amount: 1000000 },
      ],
    })
    .expect(200);
  await owner
    .post('/api/v1/transactions')
    .send({ description: 'Already bought', bucketId: shopping, amount: 200000, date: '2025-11-03' })
    .expect(201);
});
after(async () => {
  if (mongoose.connection.name === databaseName && databaseName.startsWith('fintrack_test_'))
    await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
test('planning requires authentication and an explicit monthly income', async () => {
  await request(app).get('/api/v1/planning').expect(401);
  const initial = await owner.get('/api/v1/planning?month=2025-11').expect(200);
  assert.equal(initial.body.data.income, null);
  await owner.post('/api/v1/planning/preview').send(plan()).expect(422);
});
test('monthly incomes are isolated, retain historical values, and do not duplicate on retries', async () => {
  await owner
    .put('/api/v1/planning/income')
    .send({ monthKey: '2025-10', amount: 4500000, reserve: 400000 })
    .expect(200);
  for (let i = 0; i < 2; i++)
    await owner
      .put('/api/v1/planning/income')
      .send({ monthKey: '2025-11', amount: 5000000, reserve: 500000 })
      .expect(200);
  assert.equal(await MonthlyIncome.countDocuments(), 2);
  assert.equal((await other.get('/api/v1/planning?month=2025-11')).body.data.income, null);
  const context = (await owner.get('/api/v1/planning?month=2025-11')).body.data;
  assert.equal(context.averageIncome, 4500000);
  assert.equal(context.surplus, 1000000);
  assert.equal(
    (await owner.get('/api/v1/planning?month=2025-10')).body.data.income.reserve,
    400000,
  );
});
test('purchase plan reserves savings, cuts only selected buckets and reconciles every unit', async () => {
  const result = (await owner.post('/api/v1/planning/preview').send(plan()).expect(200)).body.data;
  assert.equal(result.requiredMonthly, 1200000);
  assert.equal(result.monthlySaving, 1200000);
  assert.equal(result.totalReduction, 200000);
  assert.equal(
    result.rows.find((r: { bucketId: string }) => r.bucketId === shopping).proposed,
    800000,
  );
  assert.equal(
    result.rows.find((r: { bucketId: string }) => r.bucketId === rent).proposed,
    1500000,
  );
  assert.equal(result.plannedSpending + result.monthlySaving + 500000, 5000000);
  assert.equal(result.schedule.at(-1).totalSaved, 6000000);
  assert.equal(result.targetReachable, true);
  assert.equal(result.coveredThisMonth, false);
});
test('impossible targets preserve spent amounts and show shortfalls without invented dates', async () => {
  const estimate = (
    await owner
      .post('/api/v1/planning/preview')
      .send(plan({ targetMonth: '2025-11' }))
      .expect(200)
  ).body.data;
  assert.equal(estimate.targetReachable, false);
  assert.equal(estimate.monthlySaving, 1800000);
  assert.equal(
    estimate.rows.find((r: { bucketId: string }) => r.bucketId === shopping).proposed,
    200000,
  );
  assert.equal(estimate.shortfall, 3000000);
  await owner
    .put('/api/v1/planning/income')
    .send({ monthKey: '2025-11', amount: 0, reserve: 500000 })
    .expect(200);
  const unfunded = (await owner.post('/api/v1/planning/preview').send(plan()).expect(200)).body
    .data;
  assert.equal(unfunded.projectedMonth, null);
  assert.equal(unfunded.monthlySaving, 0);
  assert.ok(unfunded.expenseShortfall > 0);
  await owner
    .put('/api/v1/planning/income')
    .send({ monthKey: '2025-11', amount: 5000000, reserve: 500000 })
    .expect(200);
});
test('saved purchase survives reload, stays private and does not silently change budgets', async () => {
  await owner.put('/api/v1/planning/purchase').send(plan()).expect(200);
  await owner
    .put('/api/v1/planning/purchase')
    .send(plan({ name: 'Study laptop' }))
    .expect(200);
  assert.equal(await PurchasePlan.countDocuments(), 1);
  assert.equal(
    (await owner.get('/api/v1/planning?month=2025-11')).body.data.goal.name,
    'Study laptop',
  );
  assert.equal((await other.get('/api/v1/planning?month=2025-11')).body.data.goal, null);
  assert.equal(
    (await owner.get(`/api/v1/budgets/${shopping}?month=2025-11`)).body.data.amount,
    1000000,
  );
});
test('foreign and archived flexible buckets cannot be used to create or save plans', async () => {
  await owner
    .post('/api/v1/planning/preview')
    .send(plan({ flexibleBucketIds: [foreign] }))
    .expect(404);
  await owner
    .put('/api/v1/planning/purchase')
    .send(plan({ flexibleBucketIds: [foreign] }))
    .expect(404);
  await owner.delete(`/api/v1/buckets/${shopping}`).expect(200);
  await owner.post('/api/v1/planning/preview').send(plan()).expect(404);
  const reloaded = (await owner.get('/api/v1/planning?month=2025-11')).body.data;
  assert.deepEqual(reloaded.goal.flexibleBucketIds, []);
  assert.ok(
    reloaded.buckets.some(
      (b: { id: string; isArchived: boolean }) => b.id === shopping && b.isArchived,
    ),
  );
  await owner.patch(`/api/v1/buckets/${shopping}`).send({ isArchived: false }).expect(200);
});
test('strict validation rejects fractional money, invalid horizons and forged ownership', async () => {
  for (const bad of [
    { amount: 1.5 },
    { amount: -1 },
    { amount: 1_000_000_001 },
    { userId: foreign },
  ])
    await owner
      .put('/api/v1/planning/income')
      .send({ monthKey: '2025-11', amount: 10000, reserve: 0, ...bad })
      .expect(400);
  for (const bad of [
    { price: 1.5 },
    { savedAmount: 6000001 },
    { targetMonth: '2025-10' },
    { targetMonth: '2030-11' },
    { targetMonth: '2025-13' },
    { flexibleBucketIds: [food, food] },
    { userId: foreign },
  ])
    await owner.post('/api/v1/planning/preview').send(plan(bad)).expect(400);
});
test('history is only a fallback and explicitly saved zero budgets stay zero', async () => {
  await owner
    .post('/api/v1/transactions')
    .send({ description: 'Previous food', bucketId: food, amount: 90000, date: '2025-10-10' })
    .expect(201);
  let context = (await owner.get('/api/v1/planning?month=2025-12')).body.data;
  assert.equal(context.buckets.find((b: { id: string }) => b.id === food).baseline, 30000);
  await owner.put(`/api/v1/budgets/${food}`).send({ monthKey: '2025-12', amount: 0 }).expect(200);
  context = (await owner.get('/api/v1/planning?month=2025-12')).body.data;
  assert.equal(context.buckets.find((b: { id: string }) => b.id === food).baseline, 0);
});
test('already-funded goals and small prices never over-save or divide by zero', async () => {
  const funded = (
    await owner
      .post('/api/v1/planning/preview')
      .send(plan({ savedAmount: 6000000 }))
      .expect(200)
  ).body.data;
  assert.equal(funded.monthsNeeded, 0);
  assert.equal(funded.monthlySaving, 0);
  assert.equal(funded.coveredThisMonth, true);
  const tiny = (
    await owner
      .post('/api/v1/planning/preview')
      .send(plan({ price: 5, savedAmount: 0 }))
      .expect(200)
  ).body.data;
  assert.equal(tiny.requiredMonthly, 2);
  assert.equal(
    tiny.schedule.reduce((s: number, r: { contribution: number }) => s + r.contribution, 0),
    5,
  );
});
