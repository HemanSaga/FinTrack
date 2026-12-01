import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { BudgetAlert } from '../src/models/index.js';
import { flushBudgetAlerts } from '../src/services/alerts.js';
import { outbox } from '../src/services/mailer.js';
import { currentDate, currentMonth, shiftMonth } from '../src/utils/core.js';

// Every run owns a fresh database. Never use or drop the application's database.
const databaseName = `fintrack_test_${randomUUID().replaceAll('-', '')}`;
const timezone = 'Asia/Kolkata';
const month = currentMonth(timezone);
const today = currentDate(timezone);
const owner = request.agent(app);
let food = '';
let travel = '';

const spend = async (amount: number, bucketId = food, date = today) => {
  await owner
    .post('/api/v1/transactions')
    .send({ description: 'Groceries', amount, bucketId, date })
    .expect(201);
  await flushBudgetAlerts();
};

before(async () => {
  await connectDatabase(`mongodb://127.0.0.1:27017/${databaseName}`);
  await owner
    .post('/api/v1/auth/register')
    .send({
      name: 'Alert Owner',
      email: 'alerts@example.test',
      password: 'Alert-password-123',
      timezone,
    })
    .expect(201);
  const buckets = await owner.get(`/api/v1/buckets?month=${month}`);
  food = buckets.body.data.find((b: { name: string }) => b.name === 'Food').id;
  travel = buckets.body.data.find((b: { name: string }) => b.name === 'Travel').id;
  await owner
    .put('/api/v1/budgets')
    .send({
      monthKey: month,
      items: [
        { bucketId: food, amount: 100000 },
        { bucketId: travel, amount: 400000 },
      ],
    })
    .expect(200);
  await flushBudgetAlerts();
});
beforeEach(() => {
  outbox.length = 0;
});
after(async () => {
  if (mongoose.connection.name === databaseName && databaseName.startsWith('fintrack_test_'))
    await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('alerts are on by default and visible on the profile', async () => {
  const me = await owner.get('/api/v1/auth/me').expect(200);
  assert.equal(me.body.data.user.emailAlerts, true);
});

test('spending within budget sends nothing', async () => {
  await spend(60000);
  assert.equal(outbox.length, 0);
});

test('exceeding a bucket budget emails the registered address once', async () => {
  await spend(50000); // Food: 1100 of 1000
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].to, 'alerts@example.test');
  assert.match(outbox[0].subject, /Food is over budget/);
  assert.match(outbox[0].text, /₹1,100 spent of ₹1,000/);
  outbox.length = 0;
  await spend(10000);
  assert.equal(outbox.length, 0, 'the same breach is not emailed twice');
});

test('exceeding the monthly total sends a separate alert', async () => {
  await spend(400000, travel); // Total: 5200 of 5000; Travel 4000 of 4000 is not over
  assert.equal(outbox.length, 1);
  assert.match(outbox[0].subject, /Your monthly plan is over budget/);
  assert.equal(await BudgetAlert.countDocuments({ scope: 'total' }), 1);
});

test('raising a budget and exceeding it again alerts again', async () => {
  await owner.put(`/api/v1/budgets/${food}`).send({ monthKey: month, amount: 150000 }).expect(200);
  await flushBudgetAlerts();
  assert.equal(outbox.length, 0, 'raising the budget above spending is not a breach');
  await spend(40000); // Food: 1600 of 1500; total 5600 of the new 5500
  assert.equal(outbox.length, 1, 'breaches are combined into one email');
  assert.match(outbox[0].text, /Food: ₹1,600 spent of ₹1,500/);
  assert.match(outbox[0].text, /Your monthly plan: ₹5,600 spent of ₹5,500/);
});

test('lowering a budget below current spending triggers an alert', async () => {
  await owner
    .put(`/api/v1/budgets/${travel}`)
    .send({ monthKey: month, amount: 300000 })
    .expect(200);
  await flushBudgetAlerts();
  assert.equal(outbox.length, 1);
  assert.match(outbox[0].text, /Travel: ₹4,000 spent of ₹3,000/);
  assert.doesNotMatch(outbox[0].text, /Food:/, 'Food was already alerted at this budget');
});

test('past-month expenses do not send alerts', async () => {
  const lastMonth = shiftMonth(month, -1);
  await owner.put(`/api/v1/budgets/${food}`).send({ monthKey: lastMonth, amount: 100 }).expect(200);
  await spend(5000, food, `${lastMonth}-15`);
  assert.equal(outbox.length, 0);
});

test('turning alerts off stops emails', async () => {
  const res = await owner.patch('/api/v1/auth/profile').send({ emailAlerts: false }).expect(200);
  assert.equal(res.body.data.user.emailAlerts, false);
  await owner.put(`/api/v1/budgets/${food}`).send({ monthKey: month, amount: 1000 }).expect(200);
  await flushBudgetAlerts();
  assert.equal(outbox.length, 0);
});

test('turning alerts back on reports budgets that are already over', async () => {
  await owner.patch('/api/v1/auth/profile').send({ emailAlerts: true }).expect(200);
  await flushBudgetAlerts();
  assert.equal(outbox.length, 1);
  assert.match(outbox[0].text, /Food: ₹1,600 spent of ₹10/);
});

test('the forecast endpoint returns a projection for the current month', async () => {
  const res = await owner.get(`/api/v1/dashboard/forecast?month=${month}`).expect(200);
  const data = res.body.data;
  assert.equal(data.monthKey, month);
  assert.equal(data.period, 'current');
  assert.ok(['model', 'pace'].includes(data.method));
  assert.ok(data.predictedTotal >= data.spentToDate);
  assert.equal(data.path.length > 27, true);
  await request(app).get(`/api/v1/dashboard/forecast?month=${month}`).expect(401);
});

test('demo workspaces never send email', async () => {
  const demo = request.agent(app);
  await demo.post('/api/v1/auth/demo').expect(201);
  const buckets = await demo.get(`/api/v1/buckets?month=${month}`);
  const first = buckets.body.data[0].id;
  await demo.put(`/api/v1/budgets/${first}`).send({ monthKey: month, amount: 100 }).expect(200);
  await flushBudgetAlerts();
  assert.equal(outbox.length, 0);
});
