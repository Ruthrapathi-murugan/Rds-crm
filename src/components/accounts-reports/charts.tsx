"use client";

import { useSyncExternalStore } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";

/**
 * Multi-series charts for the Accounts module, in the same visual system as
 * components/charts/charts.tsx: recessive grid and axes, 4px rounded bar
 * ends, hover tooltips listing every series, text in ink colours, and a
 * legend (colour is never the only cue — series are named).
 */

export type Series = { key: string; label: string; color: string; kind?: "bar" | "line" };
type Datum = { label: string; [key: string]: string | number };

const inrCompact = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", notation: "compact", maximumFractionDigits: 1 });
const inrFull = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const compact = (paise: number) => inrCompact.format(paise / 100);
const full = (paise: number) => inrFull.format(paise / 100);

function useMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

function MultiTooltip({ active, payload, label, series }: TooltipContentProps<number, string> & { series: Series[] }) {
  if (!active || !payload?.length) return null;
  const datum = payload[0].payload as Datum;
  return (
    <div className="bg-popover text-popover-foreground animate-fade-in min-w-44 rounded-lg border px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium">{String(datum.label ?? label)}</p>
      {series.map((s) => (
        <p key={s.key} className="flex items-center gap-2 py-0.5">
          <span className="size-2 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
          <span className="text-muted-foreground">{s.label}</span>
          <span className="ml-auto font-semibold tabular-nums">{full(Number(datum[s.key] ?? 0))}</span>
        </p>
      ))}
    </div>
  );
}

export function ChartLegend({ series }: { series: Series[] }) {
  return (
    <ul className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={s.kind === "line" ? "h-0.5 w-3 rounded-full" : "size-2.5 rounded-sm"}
            style={{ background: s.color }}
          />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function Placeholder({ height }: { height: number }) {
  return <div style={{ height }} className="shimmer rounded-lg" aria-hidden="true" />;
}

const axisProps = {
  tickLine: false,
  tick: { fill: "var(--chart-axis)", fontSize: 11 },
} as const;

/** Side-by-side bars per month (e.g. income vs expenses). */
export function GroupedBarChart({ data, series, height = 280, label }: { data: Datum[]; series: Series[]; height?: number; label: string }) {
  const mounted = useMounted();
  if (!mounted) return <Placeholder height={height} />;
  return (
    <div className="flex flex-col gap-3">
      <ChartLegend series={series} />
      <div style={{ height }} className="animate-fade-in" role="img" aria-label={label}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="24%" barGap={3}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="label" {...axisProps} axisLine={{ stroke: "var(--chart-grid)" }} interval="preserveStartEnd" minTickGap={8} />
            <YAxis {...axisProps} axisLine={false} width={64} tickFormatter={(v: number) => compact(v)} />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.6 }}
              content={(props) => <MultiTooltip {...(props as TooltipContentProps<number, string>)} series={series} />}
            />
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** One measure over time that can go negative (e.g. monthly profit / loss). */
export function TrendLineChart({ data, series, height = 240, label }: { data: Datum[]; series: Series; height?: number; label: string }) {
  const mounted = useMounted();
  if (!mounted) return <Placeholder height={height} />;
  return (
    <div style={{ height }} className="animate-fade-in" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="label" {...axisProps} axisLine={{ stroke: "var(--chart-grid)" }} interval="preserveStartEnd" minTickGap={8} />
          <YAxis {...axisProps} axisLine={false} width={64} tickFormatter={(v: number) => compact(v)} />
          <ReferenceLine y={0} stroke="var(--chart-axis)" strokeDasharray="3 3" />
          <Tooltip content={(props) => <MultiTooltip {...(props as TooltipContentProps<number, string>)} series={[series]} />} />
          <Line
            dataKey={series.key}
            name={series.label}
            stroke={series.color}
            strokeWidth={2}
            dot={{ r: 3, fill: series.color, strokeWidth: 0 }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Bars for amounts in and out, with a line for the net. */
export function BarsWithLineChart({ data, series, height = 280, label }: { data: Datum[]; series: Series[]; height?: number; label: string }) {
  const mounted = useMounted();
  if (!mounted) return <Placeholder height={height} />;
  return (
    <div className="flex flex-col gap-3">
      <ChartLegend series={series} />
      <div style={{ height }} className="animate-fade-in" role="img" aria-label={label}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barCategoryGap="24%" barGap={3}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="label" {...axisProps} axisLine={{ stroke: "var(--chart-grid)" }} interval="preserveStartEnd" minTickGap={8} />
            <YAxis {...axisProps} axisLine={false} width={64} tickFormatter={(v: number) => compact(v)} />
            <ReferenceLine y={0} stroke="var(--chart-axis)" />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.6 }}
              content={(props) => <MultiTooltip {...(props as TooltipContentProps<number, string>)} series={series} />}
            />
            {series.map((s) =>
              s.kind === "line" ? (
                <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={{ r: 3, fill: s.color, strokeWidth: 0 }} isAnimationActive={false} />
              ) : (
                <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
              ),
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
