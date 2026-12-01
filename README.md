# FinTrack

**Your expenses. Your buckets. Your control.**

A personal expense notebook built with React, Vite, TypeScript, Express and MongoDB. The warm light interface includes an original WebGL budget sculpture, interactive dimensional cards, live spending charts, month-specific budgets, account authentication and private workspaces.

## Run locally

Requirements: Node.js 22.12+ and a running MongoDB instance on port 27017 (or a configured `MONGODB_URI`).

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**. The API listens on **http://localhost:4000**.

You can register a real local account or choose **Explore the demo**. Each demo creates a separate MongoDB-backed workspace with clearly labeled sample expenses and six months of history. Registered accounts start empty with eleven default buckets. All statistics, including demo statistics, are calculated by the API from database records.

Default local database: `mongodb://127.0.0.1:27017/fintrack`. To change it, copy `.env.example` to `.env` and edit `MONGODB_URI`. A random local signing secret is generated in ignored `.local/jwt-secret` if none is supplied. No account credentials or API keys are committed.

## What works

- Registration, login, logout, profile and currency/timezone preferences, password changes.
- HttpOnly JWT sessions; password changes and logout invalidate older sessions.
- Expense creation, editing, moving between buckets, deletion with confirmation, and duplicate-submit protection.
- Eleven default buckets; custom buckets with icon/color selection; archiving and restoration.
- Separate monthly budgets that preserve historical amounts, with an all-bucket planner and a reviewable copy of the previous month's plan.
- Monthly take-home income and a user-chosen reserve, with an income history summary.
- Purchase planner: enter a product price, money already saved and a target month. Review the savings schedule, funding gaps and proposed spending reductions in buckets you explicitly mark flexible. Save one focus goal per month and optionally apply the reviewed budgets.
- Quick expense entry: paste a payment message or type a note such as “coffee 120”, review the extracted amount/date/bucket and save. Parsing runs in the browser and never uploads the original message.
- Live summary cards, spending distribution, daily and six-month trends, budget comparisons, derived budget warnings and daily spending insights.
- A month-end spending forecast: a small weekday-aware regression model trained on your own recent history, with a likely range, the chance of going over budget, and "if every day / every week continues like this" comparisons.
- Budget alert emails to the registered address when the monthly plan or a bucket goes over budget (once per budget, toggle in Settings, SMTP configured via `.env`).
- Transaction search, bucket/month/date-range filters, sorting and pagination.
- Monthly reports and CSV download containing the selected month’s actual records; annual report API.
- Responsive layouts, mobile navigation, keyboard search (`⌘/Ctrl K`), new-expense shortcut (`N`), focus-managed dialogs and reduced-motion support.
- Three.js sculpture loaded on demand, with a static fallback on devices without WebGL; pointer-driven tilt and glow cards that respect reduced motion.

Currency is a **display denomination**, not foreign-exchange conversion. Changing it does not convert existing values. Timezone changes regroup UTC transaction timestamps into the newly selected local calendar.

## Commands

```sh
npm run dev          # Frontend + backend, with hot reload
npm run typecheck    # Strict TypeScript checks in both workspaces
npm test             # MongoDB-backed business and API regression suite
npm run build        # Frontend assets + compiled backend
npm start            # Express serves API and built frontend on port 4000
npm run format       # Format source and documentation
```

Tests use a new `fintrack_test_<random-id>` database on local MongoDB for every run. Only that database is removed afterwards; application data is not touched.

## Project map

```text
frontend/src/
  components/       Shared controls, forms, charts, shell and 3D scene
  pages/            Authentication, dashboard, expenses, buckets, purchase planning, reports, settings
  lib/              API hooks, types, account/month state and formatting
backend/src/
  config/           Environment and database connection
  models/           User, Bucket, BucketBudget, Transaction, MonthlyIncome and PurchasePlan
  controllers/      HTTP input parsing and service orchestration
  services/         Business rules, ownership, aggregation and demo setup
  routes/           REST routes and rate limits
  middleware/       Session authentication, origin protection and errors
  utils/            Calendar and monetary calculations
backend/tests/      Critical API and business-rule tests
design-system/      Visual decisions and UI/UX skill usage
docs/               Architecture, API, database, testing and deployment notes
```

## Design tools

UI/UX Pro Max informed the design system, dimensional layering, React patterns, accessibility and reduced-motion behavior. **21st.dev Magic MCP was successfully used** to discover and retrieve ThemeOcean's 3D Animated Tilt & Dynamic Glow Card. Its interaction pattern is adapted into the dashboard's reusable `MagicTiltCard`, connected to real budget data. See [Design sources](docs/DESIGN_SOURCES.md) for attribution and implementation details.

Graphify was used to inspect structural relationships before extending the application. Neither Graphify nor a Magic key is needed to run FinTrack.

## Production

See [Deployment](docs/DEPLOYMENT.md) for Node hosting, MongoDB Atlas, environment variables and the same-origin cookie setup. A Dockerfile is included. The application has been built and tested locally; it has not been deployed to a cloud account.

Further documentation: [Architecture](docs/ARCHITECTURE.md), [API](docs/API.md), [Database](docs/DATABASE.md), [Verification](docs/TESTING.md), [Design system](design-system/fintrack/MASTER.md). GitHub Actions runs type checks, the complete regression suite and the production build on pushes and pull requests.

## Purchase planning and quick entry

Open **Purchase planner** in the sidebar. Save the selected month's income and reserve, then enter a product and target date. Budgets stay unchanged until you review and confirm **Use proposed budgets**. The estimate is a transparent budget calculation, not a prediction of future income, prices or your current bank balance. It assumes future income and spending stay constant. Savings are not transferred automatically, and plans for different months are independent scenarios, not cumulative savings records.

In **Add expense**, paste a single debit/payment message or enter a short note. Check the filled form before saving. Supported dates are ISO (`YYYY-MM-DD`) and numeric day/month/year dates. Credit/refund/OTP messages, ambiguous amounts and different currencies require manual entry. Messages with a transaction reference receive a stable replay key; repeat imports of the same message in the same account do not create another expense. Ordinary quick notes receive new IDs so separate everyday purchases remain possible. The parser supports common formats rather than every bank's message template.

Automatic SMS inbox access is not part of this web application. A future mobile share flow or receipt upload can reduce copying without requiring inbox access. A native Android SMS integration would need appropriate permissions and distribution-policy review. No SMS, bank or third-party AI account is required for these features.

## Preview

![FinTrack dashboard with sample data](docs/screenshots/dashboard-desktop.jpg)

[Mobile dashboard](docs/screenshots/dashboard-mobile.jpg) · [Monthly budget planner](docs/screenshots/budget-planner.jpg) · [Mobile expense entry](docs/screenshots/expense-mobile.jpg)
