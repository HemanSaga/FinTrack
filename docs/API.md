# FinTrack REST API

Base: `/api/v1`. JSON requests and responses. Authentication uses the `ft_session` HttpOnly cookie; browser requests send credentials automatically. No caller-supplied user IDs are accepted.

Success: `{ "success": true, "data": ... }`.

Error: `{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "...", "fields": [{ "field": "amount", "message": "..." }] } }`. `fields` is present on validation errors only.

All amounts are **integer minor units**: ₹120.50 is `12050`. Calendar dates use `YYYY-MM-DD`; month keys use `YYYY-MM`. Dates are interpreted in the authenticated user’s timezone. Expense dates cannot be in the future. Unsupported fields are rejected.

## Authentication

| Method | Path                    | Request / result                                                         |
| ------ | ----------------------- | ------------------------------------------------------------------------ |
| POST   | `/auth/register`        | `{name, email, password, timezone?}` → `{user}`; creates eleven defaults |
| POST   | `/auth/login`           | `{email, password}` → `{user}`                                           |
| POST   | `/auth/logout`          | Revokes the user’s sessions and clears the cookie                        |
| GET    | `/auth/me`              | `{user}`; no hashes or session version exposed                           |
| PATCH  | `/auth/profile`         | Optional `{name, currency, timezone, emailAlerts}` → `{user}`            |
| PATCH  | `/auth/change-password` | `{currentPassword, newPassword}`; rotates the current session            |
| GET    | `/auth/config`          | `{demoEnabled}`                                                          |
| POST   | `/auth/demo`            | Creates an isolated sample workspace when enabled                        |

Passwords: 10–72 characters and no more than 72 UTF-8 bytes. Currencies: INR, USD, EUR, GBP. Timezones must be valid IANA names. Authentication requests are rate limited.

## Buckets and monthly budgets

| Method | Path                                          | Request / result                                                                        |
| ------ | --------------------------------------------- | --------------------------------------------------------------------------------------- |
| GET    | `/buckets?month=2026-11&includeArchived=true` | Bucket views with budget, spending, remaining, utilization and status                   |
| POST   | `/buckets`                                    | `{name, icon, color, monthKey, budget}` → `{id}`                                        |
| GET    | `/buckets/:id?month=2026-11`                  | One owned bucket view                                                                   |
| PATCH  | `/buckets/:id`                                | Any of `{name, icon, color, isArchived, monthKey, budget}`; budget requires monthKey    |
| DELETE | `/buckets/:id`                                | Archives the bucket; preserves history                                                  |
| GET    | `/budgets?month=2026-11`                      | All monthly assignments                                                                 |
| GET    | `/budgets/:bucketId?month=2026-11`            | Assignment, or zero for an unassigned month                                             |
| PUT    | `/budgets`                                    | `{monthKey, items: [{bucketId, amount}]}` → `{monthKey, updated}`; saves a monthly plan |
| PUT    | `/budgets/:bucketId`                          | `{monthKey, amount}`; creates or replaces only that month                               |

Active bucket names are unique per user, case-insensitively. Restoring an archived bucket with a conflicting active name returns 409. Colors must be six-digit hex values. Supported icon keys are listed in `backend/src/validators/index.ts`.

The batch planner accepts 1–200 unique bucket IDs and amounts from 0 to 1,000,000,000 minor units. Every bucket must be owned by the caller and active; all are checked before writing. Only submitted assignments in the selected month are changed. The upserts are retry-safe. Multi-document rollback on a database outage is not provided on standalone MongoDB; see [Architecture](ARCHITECTURE.md).

## Transactions

| Method | Path                | Request / result                                                          |
| ------ | ------------------- | ------------------------------------------------------------------------- |
| GET    | `/transactions`     | `{items, total, page, pages}`                                             |
| POST   | `/transactions`     | `{description, amount, bucketId, date, notes?, requestId?}` → transaction |
| GET    | `/transactions/:id` | One owned transaction                                                     |
| PATCH  | `/transactions/:id` | Any expense fields; refreshes derived totals automatically                |
| DELETE | `/transactions/:id` | Permanently removes one owned transaction                                 |

List query: `month`, `bucketId`, `search`, `from`, `to`, `sort`, `page`, `limit`. `sort` accepts `date-desc`, `date-asc`, `amount-desc`, `amount-asc`. Page size defaults to 12 and is capped at 100. Date ranges are inclusive local calendar days and intersect the month when both are supplied. Searches match literal text, not regular expression syntax.

`requestId` is a UUID. Retrying a creation with the same user and request ID returns the previously created transaction and prevents duplicate expenses, including concurrent requests. A retry must retain the original payload; conflicting amounts, buckets, dates, descriptions or notes return 409 `IDEMPOTENCY_CONFLICT`. New expenses and moves into archived buckets are rejected; corrections to existing archived records are allowed.

## Income and purchase planning

| Method | Path                      | Request / result                                                                                                                                             |
| ------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/planning?month=2026-11` | Owned income/reserve, bucket baselines, historical income summary and the saved focus goal                                                                   |
| PUT    | `/planning/income`        | `{monthKey, amount, reserve}` saves this month only                                                                                                          |
| POST   | `/planning/preview`       | `{monthKey, name, price, savedAmount, targetMonth, flexibleBucketIds}` returns the estimate, proposed bucket amounts, gaps, assumptions and savings schedule |
| PUT    | `/planning/purchase`      | Same body as preview, validates and saves one focus goal for the selected month without changing budgets                                                     |

All amounts are integer minor units, at most 1,000,000,000. Price must be positive, savedAmount cannot exceed price, and the target must be within 60 months including the start month. Flexible bucket IDs must be unique, active and owned by the caller. No income record returns 422 for an estimate. Saved zero income is valid and produces a funding shortfall rather than a division error. Archived buckets with existing spending or budgets remain protected in the expense baseline.

The proposed expense amounts can be reviewed and applied through the existing `PUT /budgets` endpoint. Only active buckets and the selected month are submitted. Saving a purchase goal never implicitly assigns budgets.

Quick expense parsing runs entirely in the client. There is no message-upload endpoint. Reviewed values use the normal transaction creation endpoint and its validation and replay protection.

## Analytics

| Method | Path                                           | Result                                                                                      |
| ------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| GET    | `/dashboard/overview?month=2026-11`            | Combined summary, bucket views, six monthly totals, daily totals and five recent expenses   |
| GET    | `/dashboard/summary?month=2026-11`             | Budget, spent, remaining, utilization, status, count, previous-month total, daily allowance |
| GET    | `/dashboard/forecast?month=2026-11`            | Month-end spending forecast (see below)                                                     |
| GET    | `/dashboard/bucket-breakdown?month=2026-11`    | Bucket views                                                                                |
| GET    | `/dashboard/monthly-trends?month=2026-11`      | Six months ending with the selected month                                                   |
| GET    | `/dashboard/recent-transactions?month=2026-11` | Five recent expenses                                                                        |
| GET    | `/reports/monthly?month=2026-11`               | Full monthly overview                                                                       |
| GET    | `/reports/annual?year=2026`                    | Twelve monthly totals and annual budget/spend totals                                        |

Status: below 80% `normal`, from 80% to below 100% `warning`, exactly 100% `reached`, above 100% `overspending`. A zero budget is `unbudgeted`, with finite zero utilization and the real remaining amount. Budget warnings are generated from these states, not stored as fake notifications.

Overview and monthly reports also include `pace`: `period` (`past`, `current`, `future`), `elapsedDays`, `remainingDays`, `totalDays`, `spendingDays`, `averageDailySpent` and `projectedSpent`. These use the account timezone. The projection is a simple average extrapolation for the current month only; other months return `null`.

## Spending forecast

`GET /dashboard/forecast` predicts the month-end total with a small model trained per request on the account's last 120 days of daily totals (account timezone). It is a recency-weighted ridge regression (28-day half-life) on weekday indicators and a gentle trend, so weekly rhythms carry into the forecast. Days above the 95th percentile of spending days are capped while training, so a one-off rent payment is not repeated for every remaining day. Today counts as in progress: its forecast is reduced by whatever is already recorded.

| Field                  | Meaning                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| `method`               | `model` (14+ days of history), `pace` (newer accounts: month-to-date average), `actual` (past months), `none` |
| `predictedTotal`       | Recorded spending plus the forecast for the remaining days, in whole currency units                           |
| `range`                | `{low, high}` ≈ 80% interval from the model's weighted residual spread                                        |
| `overBudgetChance`     | 0–1 probability that the month ends above the total budget; `null` without a budget                           |
| `baselines.dailyPace`  | Month-to-date daily average × days in month (only after 7 elapsed days)                                       |
| `baselines.weeklyPace` | Recorded spending plus the last 7 days' weekly rate for the remaining days                                    |
| `weekdayPattern`       | Expected spend for each weekday of the coming week, Monday first                                              |
| `path`                 | Per-day cumulative `actual` and `forecast` values for charting                                                |

## Budget alert emails

After an expense is created or edited, or a budget changes, the API checks the current month (account timezone) in the background. When the total monthly budget or any active bucket budget is exceeded, one email goes to the registered address, combining every new breach. Each (month, budget, amount) is alerted once, recorded in the `budgetalerts` collection; raising a budget and exceeding it again sends a new alert. Past months, demo workspaces and accounts with `emailAlerts: false` never receive email. Re-enabling alerts immediately reports budgets that are already over. If delivery fails, the record is released so the next change retries.

Configure SMTP with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` and `APP_URL` (used for the link in the email). Without `SMTP_HOST`, messages are logged in development instead of sent. `GET /auth/config` reports `emailDelivery`.

`GET /api/health` is public and returns 200 only when MongoDB is connected. API responses are marked `Cache-Control: no-store`.
