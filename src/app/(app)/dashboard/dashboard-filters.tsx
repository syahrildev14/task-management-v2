"use client";
/**
 * ==========================================================
 * MODUL       : src/app/(app)/dashboard/dashboard-filters.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Bar filter Dashboard admin via URL search params:
 *               periode (preset atau rentang custom lewat kalender), project, member, prioritas, reset.
 *               Nilai divalidasi ulang di server (lib/dashboard-filter.ts) — URL tidak dipercaya.
 * DIPANGGIL   : app/(app)/dashboard/page.tsx
 * ==========================================================
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import type { DateRange } from "react-day-picker";
import { id as localeId } from "react-day-picker/locale";
import { CalendarRange, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PRIORITY_LABEL } from "@/lib/format";
import { MAX_RANGE_DAYS, PERIOD_PRESETS, addDays, diffDays, formatKey, type DashboardFilter } from "@/lib/dashboard-filter";

type Opt = { id: string; name: string };

// Date lokal (komponen kalender) <-> "YYYY-MM-DD" tanpa konversi zona waktu.
const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dateOf = (k: string) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };

export function DashboardFilters({ filter, today, projects, users }: { filter: DashboardFilter; today: string; projects: Opt[]; users: Opt[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<DateRange | undefined>({ from: dateOf(filter.fromKey), to: dateOf(filter.toKey) });

  const apply = (changes: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    p.delete("d"); // format lama (?d=7|30|90)
    for (const [k, v] of Object.entries(changes)) {
      if (v && v !== "all") p.set(k, v);
      else p.delete(k);
    }
    const qs = p.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  const onPreset = (v: string) => {
    if (v === "custom") { setRange({ from: dateOf(filter.fromKey), to: dateOf(filter.toKey) }); setOpen(true); return; }
    apply({ p: v, from: null, to: null });
  };
  const applyCustom = () => {
    if (!range?.from) return;
    const from = keyOf(range.from);
    const to = keyOf(range.to ?? range.from);
    apply({ p: "custom", from, to });
    setOpen(false);
  };

  const sel = (k: string, value: string | null, placeholder: string, items: [string, string][], width = "w-[170px]") => (
    <Select value={value ?? "all"} onValueChange={(v) => apply({ [k]: v })}>
      <SelectTrigger size="sm" className={width} aria-label={placeholder}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{placeholder}: semua</SelectItem>
        {items.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
      </SelectContent>
    </Select>
  );

  const hasExtra = !!(filter.projectId || filter.userId || filter.priority);
  const isDefault = filter.preset === "30d" && !hasExtra;
  const selFrom = range?.from ? keyOf(range.from) : null;
  const selTo = range?.to ? keyOf(range.to) : selFrom;
  const selDays = selFrom && selTo ? diffDays(selFrom, selTo) + 1 : 0;

  return (
    <div className={`mb-5 flex flex-col gap-2 ${pending ? "opacity-70" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filter.preset} onValueChange={onPreset}>
          <SelectTrigger size="sm" className="w-[190px]" aria-label="Periode"><CalendarRange className="size-3.5" /><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Periode</SelectLabel>
              {PERIOD_PRESETS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
            </SelectGroup>
            <SelectSeparator />
            <SelectItem value="custom">Rentang custom</SelectItem>
          </SelectContent>
        </Select>

        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button size="sm" variant={filter.preset === "custom" ? "default" : "outline"} className="font-normal">
              <CalendarRange className="size-3.5" />
              {filter.fromKey === filter.toKey ? formatKey(filter.fromKey) : `${formatKey(filter.fromKey, filter.fromKey.slice(0, 4) !== filter.toKey.slice(0, 4))} – ${formatKey(filter.toKey)}`}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-auto p-0">
            <Calendar
              mode="range"
              locale={localeId}
              numberOfMonths={2}
              defaultMonth={range?.from ?? dateOf(addDays(today, -30))}
              selected={range}
              onSelect={setRange}
              disabled={{ after: dateOf(today) }}
              weekStartsOn={1}
            />
            <div className="flex items-center justify-between gap-3 border-t p-3 text-xs text-muted-foreground">
              <span>
                {selFrom ? `${formatKey(selFrom)}${selTo && selTo !== selFrom ? ` – ${formatKey(selTo)}` : ""} · ${selDays} hari` : "Pilih tanggal awal & akhir"}
                {selDays > MAX_RANGE_DAYS && <span className="ml-1 text-amber-600 dark:text-amber-400">(maks. {MAX_RANGE_DAYS} hari — dipotong)</span>}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Batal</Button>
                <Button size="sm" disabled={!range?.from} onClick={applyCustom}>Terapkan</Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>

        {sel("project", filter.projectId, "Project", projects.map((p) => [p.id, p.name]))}
        {sel("user", filter.userId, "Member", users.map((u) => [u.id, u.name]))}
        {sel("priority", filter.priority, "Prioritas", Object.entries(PRIORITY_LABEL), "w-[150px]")}

        {!isDefault && (
          <Button size="sm" variant="ghost" onClick={() => start(() => router.replace(pathname, { scroll: false }))}>
            <X className="size-3.5" /> Reset
          </Button>
        )}
        {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Memuat" />}
      </div>
      <p className="text-xs text-muted-foreground">
        Periode berlaku untuk grafik penyelesaian & produktivitas, on-time rate, performa member, dan aktivitas.
        Kartu “kondisi saat ini” & overdue mengikuti filter project/member/prioritas. Kapasitas = hari ini; utilisasi & heatmap = 10 hari ke depan.
      </p>
    </div>
  );
}
