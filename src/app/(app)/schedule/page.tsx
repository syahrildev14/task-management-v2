/**
 * MODUL       : src/app/(app)/schedule/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Work Schedule (versioned) organisasi & khusus user + Hari Libur nasional/perusahaan.
 */
import { requirePageAuth } from "@/server/auth/session";
import { listSchedules, listHolidays } from "@/server/services/schedule.service";
import { listUserOptions } from "@/server/services/user.service";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/common";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { formatDate, formatDateTime } from "@/lib/format";
import { dateOnlyKey, type DayRule } from "@/server/domain/business-hours";
import { VersionDialog, UserScheduleDialog, HolidayForm, DeleteHolidayButton, DeleteScheduleButton } from "./client";

export const metadata = { title: "Jadwal & Libur" };
const DOW = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

function DaysTable({ days }: { days: DayRule[] }) {
  return (
    <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
      {DOW.map((d, i) => {
        const r = days.find((x) => x.weekday === i);
        return (
          <div key={d} className={`rounded-md border p-1.5 ${r ? "" : "bg-muted/60 text-muted-foreground"}`}>
            <div className="font-medium">{d.slice(0, 3)}</div>
            {r ? <><div>{r.start}–{r.end}</div>{(r.breaks ?? []).map((b) => <div key={b.start} className="text-muted-foreground">☕ {b.start}–{b.end}</div>)}</> : <div>libur</div>}
          </div>
        );
      })}
    </div>
  );
}

export default async function SchedulePage({ searchParams }: PageProps<"/schedule">) {
  const ctx = await requirePageAuth("workschedule.view");
  const sp = await searchParams;
  const year = Number(sp.year) || new Date().getFullYear();
  const [schedules, holidays, users] = await Promise.all([listSchedules(ctx), listHolidays(ctx, year), listUserOptions(ctx)]);
  const canManage = ctx.permissions.has("workschedule.manage");
  const canHoliday = ctx.permissions.has("holiday.manage");
  return (
    <>
      <PageHeader title="Jadwal Kerja & Hari Libur" description="Hanya jam di dalam jadwal yang dihitung sebagai waktu kerja. Perubahan jadwal = versi baru (riwayat tidak berubah). Zona waktu Asia/Jakarta." actions={canManage && <UserScheduleDialog users={users.filter((u) => !schedules.some((s) => s.userId === u.id))} />} />
      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          {schedules.map((s) => {
            const current = s.versions[0];
            return (
              <Card key={s.id}>
                <CardHeader className="flex-row items-start justify-between gap-2">
                  <div>
                    <CardTitle>{s.name}</CardTitle>
                    <CardDescription>{s.isDefault ? "Default organisasi" : `Khusus: ${s.user?.name}`} · versi aktif v{current?.version} sejak {current ? formatDate(current.effectiveFrom) : "-"}</CardDescription>
                  </div>
                  <div className="flex gap-1">
                    {canManage && current && <VersionDialog scheduleId={s.id} days={current.days as DayRule[]} />}
                    {canManage && !s.isDefault && <DeleteScheduleButton id={s.id} />}
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {current && <DaysTable days={current.days as DayRule[]} />}
                  {s.versions.length > 1 && (
                    <Collapsible className="text-xs text-muted-foreground">
                      <CollapsibleTrigger className="cursor-pointer hover:text-foreground">Riwayat versi ({s.versions.length})</CollapsibleTrigger>
                      <CollapsibleContent>
                      <ul className="mt-2 space-y-1">{s.versions.map((v) => <li key={v.id}>v{v.version} — berlaku {dateOnlyKey(v.effectiveFrom)} · dibuat {formatDateTime(v.createdAt)}</li>)}</ul>
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
        <Card>
          <CardHeader><CardTitle>Hari Libur {year}</CardTitle><CardDescription>Tidak dihitung sebagai kapasitas & waktu kerja.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex gap-2 text-xs"><a className="text-primary hover:underline" href={`?year=${year - 1}`}>← {year - 1}</a><a className="ml-auto text-primary hover:underline" href={`?year=${year + 1}`}>{year + 1} →</a></div>
            {canHoliday && <HolidayForm />}
            <div className="divide-y">
              {holidays.length === 0 && <p className="text-xs text-muted-foreground">Belum ada hari libur.</p>}
              {holidays.map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div><div>{h.name}</div><div className="text-xs text-muted-foreground">{formatDate(h.date, { weekday: "long" })} · {h.type === "NATIONAL" ? "Nasional" : "Perusahaan"}</div></div>
                  {canHoliday && <DeleteHolidayButton id={h.id} name={h.name} />}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
