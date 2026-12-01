import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import type { Bucket } from './types';
export interface PurchaseInput {
  monthKey: string;
  name: string;
  price: number;
  savedAmount: number;
  targetMonth: string;
  flexibleBucketIds: string[];
}
export interface PlanningContext {
  monthKey: string;
  income: { amount: number; reserve: number } | null;
  buckets: (Bucket & {
    historicalAverage: number;
    baseline: number;
    source: 'budget' | 'history';
  })[];
  plannedSpending: number;
  surplus: number | null;
  incomeHistory: { monthKey: string; amount: number }[];
  averageIncome: number | null;
  historyStart: string;
  historyEnd: string;
  recordedHistoryMonths: number;
  goal: PurchaseInput | null;
}
export interface PurchaseEstimate {
  name: string;
  price: number;
  remaining: number;
  requiredMonthly: number;
  monthlySaving: number;
  shortfall: number;
  expenseShortfall: number;
  availableBefore: number;
  availableAfter: number;
  plannedSpending: number;
  totalReduction: number;
  coveredThisMonth: boolean;
  targetReachable: boolean;
  monthsNeeded: number | null;
  projectedMonth: string | null;
  rows: {
    bucketId: string;
    name: string;
    isArchived: boolean;
    spent: number;
    baseline: number;
    proposed: number;
    flexible: boolean;
    reduction: number;
  }[];
  schedule: { monthKey: string; contribution: number; totalSaved: number }[];
  assumptions: string[];
}
export const usePlanning = (month: string) =>
  useQuery({
    queryKey: ['finance', 'planning', month],
    queryFn: () => get<PlanningContext>('/planning', { month }),
  });
export function minor(value: string, label: string, positive = false) {
  if (
    !/^\d+(\.\d{1,2})?$/.test(value) ||
    Number(value) > 10_000_000 ||
    (positive && Number(value) <= 0)
  )
    throw new Error(
      `${label}: enter ${positive ? 'a positive amount' : '0 or more'} with at most two decimal places (maximum 10,000,000).`,
    );
  return Math.round(Number(value) * 100);
}
