"use client";
/**
 * ==========================================================
 * MODUL       : src/app/(app)/automation/template-filters.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Cari & filter template automation via URL search params
 *               (q, status, strategy, frequency, priority, projectId, assigneeId) + urutan (sort) & jumlah per halaman.
 *               Mengubah filter/urutan mereset ke halaman 1. Divalidasi ulang di server
 *               (automation.service listTemplates).
 * DIPANGGIL   : app/(app)/automation/page.tsx
 * ==========================================================
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PRIORITY_LABEL } from "@/lib/format";

type Opt = { id: string; name: string };
const KEYS = ["q", "status", "strategy", "frequency", "priority", "projectId", "assigneeId"] as const;

export function TemplateFilters({ projects, users, strategies, frequencies, sorts, pageSizes }: { projects: Opt[]; users: Opt[]; strategies: Record<string, string>; frequencies: Record<string, string>; sorts: Record<string, string>; pageSizes: readonly number[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [pending, start] = useTransition();

  const set = (k: string, v: string | null) => {
    const p = new URLSearchParams(sp.toString());
    if (v && v !== "all") p.set(k, v);
    else p.delete(k);
    p.delete("page");
    const qs = p.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  // Cari otomatis 350 ms setelah berhenti mengetik (Enter juga langsung mencari).
  const setRef = useRef(set);
  useEffect(() => { setRef.current = set; });
  useEffect(() => {
    if (q.trim() === (sp.get("q") ?? "")) return;
    const t = setTimeout(() => setRef.current("q", q.trim() || null), 350);
    return () => clearTimeout(t);
  }, [q, sp]);

  const sel = (k: string, placeholder: string, items: [string, string][], width = "w-[160px]") => (
    <Select value={sp.get(k) ?? "all"} onValueChange={(v) => set(k, v)}>
      <SelectTrigger size="sm" className={width} aria-label={placeholder}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{placeholder}: semua</SelectItem>
        {items.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
      </SelectContent>
    </Select>
  );
  const hasFilter = KEYS.some((k) => sp.get(k));

  return (
    <div className={`mb-4 flex flex-wrap items-center gap-2 ${pending ? "opacity-70" : ""}`}>
      <form onSubmit={(e) => { e.preventDefault(); set("q", q.trim() || null); }} className="relative">
        <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} placeholder="Cari nama / judul task…" aria-label="Cari template automation" className="h-7 w-60 pl-8" />
      </form>
      {sel("status", "Status", [["active", "Aktif"], ["inactive", "Nonaktif"]], "w-[140px]")}
      {sel("strategy", "Strategi", Object.entries(strategies), "w-[190px]")}
      {sel("frequency", "Frekuensi", Object.entries(frequencies))}
      {sel("priority", "Prioritas", Object.entries(PRIORITY_LABEL), "w-[150px]")}
      {sel("projectId", "Project", projects.map((p) => [p.id, p.name]))}
      {sel("assigneeId", "Assignee", users.map((u) => [u.id, u.name]))}
      <div className="ml-auto flex items-center gap-2">
        <Select value={sp.get("sort") ?? "newest"} onValueChange={(v) => set("sort", v === "newest" ? null : v)}>
          <SelectTrigger size="sm" className="w-[170px]" aria-label="Urutkan"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(sorts).map(([v, l]) => <SelectItem key={v} value={v}>Urut: {l}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={sp.get("pageSize") ?? String(pageSizes[0])} onValueChange={(v) => set("pageSize", v === String(pageSizes[0]) ? null : v)}>
          <SelectTrigger size="sm" className="w-[110px]" aria-label="Jumlah per halaman"><SelectValue /></SelectTrigger>
          <SelectContent>{pageSizes.map((n) => <SelectItem key={n} value={String(n)}>{n} / hal</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {hasFilter && (
        <Button size="sm" variant="ghost" onClick={() => { setQ(""); start(() => router.replace(pathname, { scroll: false })); }}>
          <X className="size-3.5" /> Reset
        </Button>
      )}
      {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Memuat" />}
    </div>
  );
}
