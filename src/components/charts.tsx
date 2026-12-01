"use client";
/**
 * ==========================================================
 * MODUL       : src/components/charts.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Grafik Recharts (donut status, bar, line, kapasitas vs beban, heatmap workload).
 *               Data selalu berasal dari server (query DB) — tidak ada angka dummy.
 * DIPANGGIL   : /dashboard, /my-capacity, /my-performance, /workload, /kpi
 * ==========================================================
 */
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { STATUS_COLOR, STATUS_LABEL, formatMinutes } from "@/lib/format";
import { cn } from "@/lib/utils";

const axis = { fontSize: 11, fill: "var(--muted-foreground)" };
const tooltipStyle = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--popover-foreground)" } };
const shortDate = (d: string) => d.slice(5).split("-").reverse().join("/");
// Seri dashboard dapat berupa ember harian/mingguan/bulanan: server mengirim `label` siap tampil.
const xAxisFor = (data: { label?: string }[]) => (data[0]?.label !== undefined ? { dataKey: "label" } : { dataKey: "date", tickFormatter: shortDate });
const tooltipLabel = (data: { label?: string }[], l: string) => (data[0]?.label !== undefined ? l : shortDate(l));

export function StatusDonut({ data }: { data: { status: string; count: number }[] }) {
  const total = data.reduce((s, d) => s + d.count, 0);
  return (
    <div className="flex flex-col items-center gap-3 sm:flex-row">
      <div className="relative h-48 w-48 shrink-0">
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data.filter((d) => d.count > 0)} dataKey="count" nameKey="status" innerRadius={55} outerRadius={80} paddingAngle={2} strokeWidth={0}>
              {data.filter((d) => d.count > 0).map((d) => <Cell key={d.status} fill={STATUS_COLOR[d.status]} />)}
            </Pie>
            <Tooltip {...tooltipStyle} formatter={(v, n) => [v, STATUS_LABEL[String(n)]]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold">{total}</span>
          <span className="text-xs text-muted-foreground">task</span>
        </div>
      </div>
      <ul className="grid w-full grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-1">
        {data.map((d) => (
          <li key={d.status} className="flex items-center gap-2">
            <span className="size-2.5 rounded-full" style={{ background: STATUS_COLOR[d.status] }} />
            <span className="text-muted-foreground">{STATUS_LABEL[d.status]}</span>
            <span className="ml-auto font-medium tabular-nums">{d.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CompletionBar({ data }: { data: { date: string; label?: string; onTime: number; late: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ left: -20, right: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis {...xAxisFor(data)} tick={axis} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis allowDecimals={false} tick={axis} tickLine={false} axisLine={false} />
        <Tooltip {...tooltipStyle} labelFormatter={(l) => tooltipLabel(data, String(l))} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="onTime" name="Tepat waktu" stackId="a" fill="var(--chart-2)" radius={[0, 0, 0, 0]} />
        <Bar dataKey="late" name="Terlambat" stackId="a" fill="var(--chart-4)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function ProductivityLine({ data }: { data: { date: string; label?: string; actualMinutes: number; estimatedMinutes: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data.map((d) => ({ ...d, actualH: +(d.actualMinutes / 60).toFixed(1), estH: +(d.estimatedMinutes / 60).toFixed(1) }))} margin={{ left: -20, right: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis {...xAxisFor(data)} tick={axis} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tick={axis} tickLine={false} axisLine={false} unit="j" />
        <Tooltip {...tooltipStyle} labelFormatter={(l) => tooltipLabel(data, String(l))} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line type="monotone" dataKey="estH" name="Estimasi (jam)" stroke="var(--chart-3)" strokeWidth={2} dot={false} />
        <Line type="monotone" dataKey="actualH" name="Realisasi (jam)" stroke="var(--chart-1)" strokeWidth={2} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function CapacityChart({ days }: { days: { date: string; capacity: number; load: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={days.map((d) => ({ ...d, capH: +(d.capacity / 60).toFixed(1), loadH: +(d.load / 60).toFixed(1) }))} margin={{ left: -20, right: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} tick={axis} tickLine={false} axisLine={false} />
        <YAxis tick={axis} tickLine={false} axisLine={false} unit="j" />
        <Tooltip {...tooltipStyle} labelFormatter={(l) => shortDate(String(l))} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="capH" name="Kapasitas (jam)" fill="var(--chart-2)" radius={[4, 4, 0, 0]} />
        <Bar dataKey="loadH" name="Beban terencana (jam)" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function HorizontalBars({ data, valueKey, label, unit = "" }: { data: Record<string, string | number>[]; valueKey: string; label: string; unit?: string }) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, data.length * 34)}>
      <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
        <XAxis type="number" tick={axis} tickLine={false} axisLine={false} unit={unit} />
        <YAxis type="category" dataKey="name" tick={axis} tickLine={false} axisLine={false} width={110} />
        <Tooltip {...tooltipStyle} />
        <Bar dataKey={valueKey} name={label} fill="var(--chart-1)" radius={[0, 4, 4, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function ScoreTrend({ data }: { data: { date: string; score: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ left: -20, right: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} tick={axis} tickLine={false} axisLine={false} />
        <YAxis domain={[0, 100]} tick={axis} tickLine={false} axisLine={false} />
        <Tooltip {...tooltipStyle} labelFormatter={(l) => shortDate(String(l))} />
        <Line type="monotone" dataKey="score" name="Skor KPI" stroke="var(--chart-1)" strokeWidth={2} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Heatmap workload: baris = member, kolom = hari; warna = beban/kapasitas. */
export function WorkloadHeatmap({ rows }: { rows: { userId: string; name: string; days: { date: string; capacity: number; load: number }[] }[] }) {
  const dates = rows[0]?.days.map((d) => d.date) ?? [];
  const tone = (c: number, l: number) => {
    if (c === 0) return l > 0 ? "bg-red-500/70 text-white" : "bg-muted";
    const r = l / c;
    return r === 0 ? "bg-emerald-500/10" : r <= 0.5 ? "bg-emerald-500/30" : r <= 0.85 ? "bg-emerald-500/60" : r <= 1 ? "bg-amber-400/70" : "bg-red-500/70 text-white";
  };
  return (
    <div className="thin-scroll overflow-x-auto">
      <table className="w-full border-separate border-spacing-1 text-xs">
        <thead>
          <tr>
            <th className="w-36 text-left font-medium text-muted-foreground">Member</th>
            {dates.map((d) => <th key={d} className="min-w-11 font-medium text-muted-foreground">{shortDate(d)}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.userId}>
              <td className="truncate pr-2 font-medium">{r.name}</td>
              {r.days.map((d) => (
                <td key={d.date} title={`${r.name} · ${d.date}\nBeban ${formatMinutes(d.load)} / kapasitas ${formatMinutes(d.capacity)}`} className={cn("h-8 rounded text-center tabular-nums", tone(d.capacity, d.load))}>
                  {d.capacity === 0 && d.load === 0 ? "" : d.capacity ? `${Math.round((d.load / d.capacity) * 100)}%` : "!"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1"><span className="size-3 rounded bg-emerald-500/30" /> ≤50%</span>
        <span className="flex items-center gap-1"><span className="size-3 rounded bg-emerald-500/60" /> ≤85%</span>
        <span className="flex items-center gap-1"><span className="size-3 rounded bg-amber-400/70" /> ≤100%</span>
        <span className="flex items-center gap-1"><span className="size-3 rounded bg-red-500/70" /> overload</span>
        <span className="flex items-center gap-1"><span className="size-3 rounded bg-muted" /> libur</span>
      </div>
    </div>
  );
}
