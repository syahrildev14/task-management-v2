/**
 * MODUL       : src/app/(app)/profile/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Profil, ganti password, status akun, role & skill (read-only).
 */
import { requirePageAuth } from "@/server/auth/session";
import { getProfile } from "@/server/services/user.service";
import { PageHeader } from "@/components/common";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { ProfileForm, PasswordForm } from "./client";

export const metadata = { title: "Profil" };

export default async function ProfilePage() {
  const ctx = await requirePageAuth();
  const p = await getProfile(ctx);
  return (
    <>
      <PageHeader title="Profil" description={p.email} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Data Diri</CardTitle></CardHeader>
          <CardContent><ProfileForm initial={{ name: p.name, phone: p.phone ?? "", position: p.position ?? "" }} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Ganti Password</CardTitle><CardDescription>Minimal 8 karakter, berisi huruf & angka. Sesi di perangkat lain akan dikeluarkan.</CardDescription></CardHeader>
          <CardContent><PasswordForm mustChange={p.mustChangePassword} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Status Akun</CardTitle></CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Status</span><span className="font-medium text-emerald-600">{p.isActive ? "Aktif" : "Nonaktif"}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Role</span><span>{p.roles.map((r) => r.role.name).join(", ")}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Kapasitas kerja</span><span>{p.capacityPercent}% dari jadwal</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Login terakhir</span><span>{formatDateTime(p.lastLoginAt)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Terdaftar</span><span>{formatDateTime(p.createdAt)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Skill</span><span className="text-right">{p.skills.map((s) => `${s.category.name} (${s.level}/5)`).join(", ") || "-"}</span></div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
