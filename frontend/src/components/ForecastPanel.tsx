import {
  Area,
  ComposedChart,
  CartesianGrid,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BrainCircuit, CalendarDays, CalendarRange } from 'lucide-react';
import { useForecast } from '../lib/api';
import { useAuth } from '../lib/context';
import { money, monthTitle } from '../lib/format';
import type { Forecast } from '../lib/types';

function verdict(data: Forecast, currency?: string) {
  const predicted = data.predictedTotal!;
  if (!data.budget) return 'Set a monthly plan to see how this compares.';
  if (data.spentToDate > data.budget)
    return `You’re already ${money(data.spentToDate - data.budget, currency)} over your plan.`;
  const chance = Math.round((data.overBudgetChance ?? 0) * 100);
  if (predicted > data.budget)
    return `Likely to finish ${money(predicted - data.budget, currency)} over your plan (${chance}% chance of going over).`;
  return `On course to finish ${money(data.budget - predicted, currency)} under your plan${
    chance >= 5 ? ` (${chance}% chance of going over)` : ''
  }.`;
}

export function ForecastPanel({ month }: { month: string }) {
  const { user } = useAuth();
  const currency = user?.currency;
  const { data } = useForecast(month);
  if (!data || data.period === 'past' || data.predictedTotal === null) return null;
  const over = data.budget > 0 && data.predictedTotal > data.budget;
  const scenarios = [
    {
      icon: <CalendarDays size={16} />,
      label: 'If every day matches your average so far',
      value: data.baselines.dailyPace,
    },
    {
      icon: <CalendarRange size={16} />,
      label: 'If every week matches the last 7 days',
      value: data.baselines.weeklyPace,
    },
    {
      icon: <BrainCircuit size={16} />,
      label: 'Weekday-aware forecast',
      value: data.predictedTotal,
    },
  ].filter((s) => s.value !== null);
  const peak = Math.max(...data.weekdayPattern.map((d) => d.expected), 1);
  const points = data.path.map((p) => ({ ...p, label: p.day.slice(-2) }));
  return (
    <section className="panel forecast-panel" aria-label="Month-end spending forecast">
      <div className="panel-heading">
        <div>
          <h2>Where {monthTitle(month).split(' ')[0]} is heading</h2>
          <p>
            {data.method === 'model'
              ? `Learned from your last ${data.trainingDays} days of spending`
              : 'Based on this month’s pace — the forecast sharpens after two weeks of history'}
          </p>
        </div>
        <span className="chart-key-group">
          <span className="chart-key">
            <i />
            Recorded
          </span>
          <span className="chart-key forecast-key">
            <i />
            Forecast
          </span>
        </span>
      </div>
      <div className="forecast-body">
        <div className="forecast-summary">
          <p className="forecast-label">PROJECTED MONTH-END TOTAL</p>
          <strong className={`forecast-total ${over ? 'over' : ''}`}>
            {money(data.predictedTotal, currency)}
          </strong>
          {data.range && data.range.high > data.range.low && (
            <span className="forecast-range">
              Likely between {money(data.range.low, currency)} and{' '}
              {money(data.range.high, currency)}
            </span>
          )}
          <p className={`forecast-verdict ${over ? 'over' : ''}`}>{verdict(data, currency)}</p>
          <ul className="forecast-scenarios">
            {scenarios.map((s) => (
              <li key={s.label}>
                <span>{s.icon}</span>
                <small>{s.label}</small>
                <b>{money(s.value!, currency)}</b>
              </li>
            ))}
          </ul>
        </div>
        <div className="forecast-visual">
          <div
            className="forecast-chart"
            role="img"
            aria-label={`Cumulative spending with forecast reaching ${money(data.predictedTotal, currency)}`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={points} margin={{ top: 16, right: 8, bottom: 2, left: -13 }}>
                <defs>
                  <linearGradient id="forecastFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#81ae76" stopOpacity={0.28} />
                    <stop offset="98%" stopColor="#81ae76" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#e9ede6" vertical={false} strokeDasharray="3 5" />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: '#7d887f', fontSize: 11 }}
                  minTickGap={30}
                  dy={10}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: '#7d887f', fontSize: 11 }}
                  tickFormatter={(v) => money(Number(v), currency, true)}
                  width={67}
                  domain={[0, (max: number) => Math.max(max, data.budget) * 1.05]}
                />
                <Tooltip
                  formatter={(value, name) => [
                    money(Number(value), currency),
                    name === 'actual' ? 'Recorded so far' : 'Forecast total',
                  ]}
                  labelFormatter={(label) => `${label} ${monthTitle(month).split(' ')[0]}`}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #e6ebe2',
                    boxShadow: '0 6px 24px #193b2910',
                    fontSize: 13,
                  }}
                />
                {data.budget > 0 && (
                  <ReferenceLine
                    y={data.budget}
                    stroke="#c59b60"
                    strokeDasharray="4 4"
                    label={{
                      value: 'Plan',
                      position: 'insideTopLeft',
                      fill: '#a7814c',
                      fontSize: 11,
                    }}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="actual"
                  stroke="#4f8255"
                  strokeWidth={2.5}
                  fill="url(#forecastFill)"
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="forecast"
                  stroke={over ? '#b74141' : '#7aa86a'}
                  strokeWidth={2.5}
                  strokeDasharray="6 5"
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {data.weekdayPattern.length > 0 && (
            <div className="weekday-pattern" aria-label="Expected spending by weekday">
              <p>YOUR WEEKLY RHYTHM</p>
              <div>
                {data.weekdayPattern.map((d) => (
                  <span
                    key={d.weekday}
                    title={`${d.weekday}: about ${money(d.expected, currency)}`}
                  >
                    <i style={{ height: `${Math.max(6, (d.expected / peak) * 100)}%` }} />
                    <small>{d.weekday.slice(0, 1)}</small>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
