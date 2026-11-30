"use client";
/**
 * MODUL       : src/components/tasks/task-filters.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Filter daftar task via URL search params (status, prioritas, project, kategori, overdue, view).
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition, useState } from "react";
import { KanbanSquare, List, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PRIORITY_LABEL, STATUS_LABEL } from "@/lib/format";

type Opt = { id: string; name: string };

export function TaskFilters({ projects, categories, users, showView = true }: { projects: Opt[]; categories: Opt[]; users?: Opt[]; showView?: boolean }) {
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
    start(() => router.replace(`${pathname}?${p.toString()}`));
  };
  const view = sp.get("view") ?? "list";
  const sel = (k: string, placeholder: string, items: [string, string][]) => (
    <Select value={sp.get(k) ?? "all"} onValueChange={(v) => set(k, v)}>
      <SelectTrigger size="sm" className="w-[150px]"><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{placeholder}: semua</SelectItem>
        {items.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
      </SelectContent>
    </Select>
  );
  const hasFilter = ["q", "status", "priority", "projectId", "categoryId", "overdue", "assigneeId", "due"].some((k) => sp.get(k));
  return (
    <div className={`mb-4 flex flex-wrap items-center gap-2 ${pending ? "opacity-70" : ""}`}>
      <form onSubmit={(e) => { e.preventDefault(); set("q", q.trim() || null); }} className="relative">
        <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari judul / kode…" className="h-7 w-52 pl-8" />
      </form>
      {sel("status", "Status", Object.entries(STATUS_LABEL))}
      {sel("priority", "Prioritas", Object.entries(PRIORITY_LABEL))}
      {sel("projectId", "Project", projects.map((p) => [p.id, p.name]))}
      {categories.length > 0 && sel("categoryId", "Kategori", categories.map((c) => [c.id, c.name]))}
      {users && sel("assigneeId", "Assignee", users.map((u) => [u.id, u.name]))}
      {sel("due", "Deadline", [["today", "Hari ini"], ["week", "7 hari ke depan"], ["none", "Tanpa deadline"]])}
      <Button size="sm" variant={sp.get("overdue") ? "default" : "outline"} onClick={() => set("overdue", sp.get("overdue") ? null : "1")}>Overdue</Button>
      {hasFilter && <Button size="sm" variant="ghost" onClick={() => { setQ(""); start(() => router.replace(`${pathname}${view !== "list" ? "?view=" + view : ""}`)); }}><X className="size-3.5" /> Reset</Button>}
      {showView && (
        <div className="ml-auto flex rounded-lg border p-0.5">
          <Button size="xs" variant={view === "list" ? "secondary" : "ghost"} onClick={() => set("view", null)}><List className="size-3.5" /> List</Button>
          <Button size="xs" variant={view === "kanban" ? "secondary" : "ghost"} onClick={() => set("view", "kanban")}><KanbanSquare className="size-3.5" /> Kanban</Button>
        </div>
      )}
    </div>
  );
}
