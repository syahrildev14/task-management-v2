"use client";
/** MODUL : src/app/(app)/workload/rebalance.tsx — pilihan admin atas rekomendasi rebalancing. */
import { useState } from "react";
import { ArrowRightLeft, UserPlus, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setAssigneesAction } from "@/actions/task";
import { confirmAction, runWithFeedback } from "@/lib/swal";

export function RebalanceActions({ taskId, fromId, toId, toName }: { taskId: string; fromId: string; toId: string; toName: string }) {
  const [done, setDone] = useState<string | null>(null);
  if (done) return <span className="flex items-center gap-1 text-xs text-emerald-600"><Check className="size-3.5" /> {done}</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      <Button size="xs" variant="ghost" onClick={() => setDone("Dipertahankan")}>Pertahankan</Button>
      <Button size="xs" variant="outline" onClick={async () => {
        if (!(await confirmAction({ title: `Tambah ${toName} sebagai assignee?`, text: "Task menjadi multi-assignee; estimasi dibagi rata." }))) return;
        if (await runWithFeedback(() => setAssigneesAction(taskId, [fromId, toId], "Rebalancing workload: tambah assignee"), "Assignee ditambahkan")) setDone("Ditambah");
      }}><UserPlus className="size-3" /> Tambah</Button>
      <Button size="xs" onClick={async () => {
        if (!(await confirmAction({ title: `Pindahkan ke ${toName}?`, text: "Assignee lama dilepas; riwayat & segmen waktunya tetap tersimpan." }))) return;
        if (await runWithFeedback(() => setAssigneesAction(taskId, [toId], "Rebalancing workload: pindah assignee"), "Task dipindahkan")) setDone("Dipindah");
      }}><ArrowRightLeft className="size-3" /> Pindahkan</Button>
    </div>
  );
}
