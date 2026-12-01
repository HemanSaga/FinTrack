import type { Request, Response } from 'express';
import { MonthlyIncome, PurchasePlan } from '../models/index.js';
import { currentMonth } from '../utils/core.js';
import { incomeSchema, monthSchema, purchasePlanSchema } from '../validators/index.js';
import { planningContext, previewPurchase } from '../services/planning.js';
export async function getPlanning(req: Request, res: Response) {
  const month = monthSchema.parse(req.query.month || currentMonth(req.account.timezone));
  res.json({ success: true, data: await planningContext(req.account, month) });
}
export async function saveIncome(req: Request, res: Response) {
  const { monthKey, amount, reserve } = incomeSchema.parse(req.body);
  await MonthlyIncome.findOneAndUpdate(
    { userId: req.account._id, monthKey },
    { $set: { amount, reserve } },
    { upsert: true, runValidators: true },
  );
  res.json({ success: true, data: { monthKey, amount, reserve } });
}
export async function preview(req: Request, res: Response) {
  res.json({
    success: true,
    data: await previewPurchase(req.account, purchasePlanSchema.parse(req.body)),
  });
}
export async function savePurchase(req: Request, res: Response) {
  const values = purchasePlanSchema.parse(req.body);
  const estimate = await previewPurchase(req.account, values);
  await PurchasePlan.findOneAndUpdate(
    { userId: req.account._id, monthKey: values.monthKey },
    { $set: values },
    { upsert: true, runValidators: true },
  );
  res.json({ success: true, data: estimate });
}
