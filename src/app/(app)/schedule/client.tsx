"use client";
/** MODUL : src/app/(app)/schedule/client.tsx — editor hari kerja (versi baru), jadwal khusus user, hari libur. */
import { useState } from "react";
import { CalendarPlus, Plus, Trash2, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { addScheduleVersionAction, createUserScheduleAction, deleteUserScheduleAction, createHolidayAction, deleteHolidayAction } from "@/actions/management";
import { confirmAction, runWithFeedback } from "@/lib/swal";
import { SelectField } from "@/components/select-field";
import type { DayRule } from "@/server/domain/business-hours";

const DOW = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const todayKey = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
type Row = { on: boolean; start: string; end: string; bStart: string; bEnd: string };

function toRows(days: DayRule[]): Row[] {
  return DOW.map((_, i) => {
    const d = days.find((x) => x.weekday === i);
    return { on: !!d, start: d?.start ?? "08:00", end: d?.end ?? "17:00", bStart: d?.breaks?.[0]?.start ?? "", bEnd: d?.breaks?.[0]?.end ?? "" };
  });
}
function fromRows(rows: Row[]): DayRule[] {
  return rows.flatMap((r, weekday) => (r.on ? [{ weekday, start: r.start, end: r.end, breaks: r.bStart && r.bEnd ? [{ start: r.bStart, end: r.bEnd }] : [] }] : []));
}

function DaysEditor({ rows, setRows }: { rows: Row[]; setRows: (r: Row[]) => void }) {
  const set = (i: number, k: keyof Row, v: string | boolean) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-[90px_1fr_1fr_1fr_1fr] gap-2 text-[11px] text-muted-foreground"><span>Hari</span><span>Mulai</span><span>Selesai</span><span>Istirahat</span><span>s/d</span></div>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[90px_1fr_1fr_1fr_1fr] items-center gap-2">
          <label className="flex items-center gap-1.5 text-sm"><Checkbox checked={r.on} onCheckedChange={(c) => set(i, "on", !!c)} />{DOW[i]}</label>
          <Input type="time" disabled={!r.on} value={r.start} onChange={(e) => set(i, "start", e.target.value)} className="h-7" />
          <Input type="time" disabled={!r.on} value={r.end} onChange={(e) => set(i, "end", e.target.value)} className="h-7" />
          <Input type="time" disabled={!r.on} value={r.bStart} onChange={(e) => set(i, "bStart", e.target.value)} className="h-7" />
          <Input type="time" disabled={!r.on} value={r.bEnd} onChange={(e) => set(i, "bEnd", e.target.value)} className="h-7" />
        </div>
      ))}
    </div>
  );
}

export function VersionDialog({ scheduleId, days }: { scheduleId: string; days: DayRule[] }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(() => toRows(days));
  const [from, setFrom] = useState(todayKey());
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { setRows(toRows(days)); setOpen(true); }}><CalendarPlus className="size-3.5" /> Versi baru</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>Versi Jadwal Baru</DialogTitle><DialogDescription>Versi lama tetap dipakai untuk tanggal sebelum tanggal berlaku, sehingga perhitungan task lama tidak berubah.</DialogDescription></DialogHeader>
          <Field><FieldLabel>Berlaku mulai</FieldLabel><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-48" /></Field>
          <DaysEditor rows={rows} setRows={setRows} />
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Batal</Button><Button onClick={async () => { if (!(await confirmAction({ title: "Simpan versi jadwal baru?", text: `Berlaku mulai ${from}.` }))) return; if (await runWithFeedback(() => addScheduleVersionAction({ scheduleId, effectiveFrom: from, days: fromRows(rows) }))) setOpen(false); }}>Simpan Versi</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function UserScheduleDialog({ users }: { users: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [rows, setRows] = useState(() => toRows([1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "08:00", end: "17:00", breaks: [{ start: "12:00", end: "13:00" }] }))));
  const [from, setFrom] = useState("2020-01-01");
  return (
    <>
      <Button onClick={() => setOpen(true)}><UserCog className="size-4" /> Jadwal Khusus User</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>Jadwal Khusus User</DialogTitle><DialogDescription>Menggantikan jadwal organisasi untuk user tersebut (mis. shift, paruh waktu).</DialogDescription></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field><FieldLabel>User</FieldLabel><SelectField value={userId} onValueChange={setUserId} placeholder="— pilih —" options={users.map((u) => ({ value: u.id, label: u.name }))} /></Field>
            <Field><FieldLabel>Berlaku mulai</FieldLabel><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          </div>
          <DaysEditor rows={rows} setRows={setRows} />
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Batal</Button><Button disabled={!userId} onClick={async () => { if (await runWithFeedback(() => createUserScheduleAction({ userId, name: "", effectiveFrom: from, days: fromRows(rows) }))) setOpen(false); }}>Simpan</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function DeleteScheduleButton({ id }: { id: string }) {
  return <Button size="sm" variant="ghost" onClick={async () => { if (await confirmAction({ title: "Hapus jadwal khusus?", text: "User kembali memakai jadwal organisasi. Task yang sudah SELESAI tidak terpengaruh.", danger: true, confirmText: "Hapus" })) await runWithFeedback(() => deleteUserScheduleAction(id)); }}><Trash2 className="size-3.5" /></Button>;
}

export function HolidayForm() {
  const [v, setV] = useState({ date: "", name: "", type: "NATIONAL" as "NATIONAL" | "COMPANY" });
  return (
    <form className="grid grid-cols-[1fr_auto] gap-2" onSubmit={async (e) => { e.preventDefault(); if (await runWithFeedback(() => createHolidayAction(v))) setV({ ...v, date: "", name: "" }); }}>
      <Input type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} required />
      <SelectField aria-label="Jenis libur" className="w-auto" value={v.type} onValueChange={(type) => setV({ ...v, type: type as "NATIONAL" | "COMPANY" })} options={[{ value: "NATIONAL", label: "Nasional" }, { value: "COMPANY", label: "Perusahaan" }]} />
      <Input placeholder="Nama hari libur" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required />
      <Button type="submit" size="sm"><Plus className="size-3.5" /> Tambah</Button>
    </form>
  );
}

export function DeleteHolidayButton({ id, name }: { id: string; name: string }) {
  return <Button size="icon-xs" variant="ghost" onClick={async () => { if (await confirmAction({ title: `Hapus libur "${name}"?`, danger: true, confirmText: "Hapus" })) await runWithFeedback(() => deleteHolidayAction(id)); }}><Trash2 className="size-3.5" /></Button>;
}
