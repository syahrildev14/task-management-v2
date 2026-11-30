"use client";
/** MODUL : src/app/(app)/roles/client.tsx — matriks permission per role + buat/hapus role. */
import { Fragment, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { saveRoleAction, deleteRoleAction } from "@/actions/management";
import { confirmAction, runWithFeedback } from "@/lib/swal";

type Role = { id: string; key: string; name: string; description: string | null; isSystem: boolean; users: number; permissions: string[] };
type Perm = { key: string; group: string; description: string | null };

export function RoleMatrix({ roles, permissions }: { roles: Role[]; permissions: Perm[] }) {
  const [state, setState] = useState<Record<string, Set<string>>>(() => Object.fromEntries(roles.map((r) => [r.id, new Set(r.permissions)])));
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [nr, setNr] = useState({ name: "", key: "", description: "" });
  const groups = [...new Set(permissions.map((p) => p.group))];
  const toggle = (roleId: string, key: string, on: boolean) => {
    setState((s) => { const n = new Set(s[roleId]); if (on) n.add(key); else n.delete(key); return { ...s, [roleId]: n }; });
    setDirty((d) => new Set(d).add(roleId));
  };
  return (
    <>
      <div className="mb-4 flex justify-end"><Button onClick={() => setOpen(true)}><Plus className="size-4" /> Role Baru</Button></div>
      <Card>
        <CardContent className="thin-scroll overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3 text-left font-medium">Permission</th>
                {roles.map((r) => (
                  <th key={r.id} className="min-w-28 px-2 py-2 text-center align-bottom font-medium">
                    <div>{r.name}</div>
                    <div className="text-[11px] font-normal text-muted-foreground">{r.users} user</div>
                    <div className="mt-1 flex justify-center gap-1">
                      {r.key !== "super_admin" && dirty.has(r.id) && <Button size="xs" onClick={async () => { const ok = await runWithFeedback(() => saveRoleAction(r.id, { name: r.name, key: r.key, description: r.description, permissions: [...state[r.id]] }), `Role ${r.name} disimpan`); if (ok) setDirty((d) => { const n = new Set(d); n.delete(r.id); return n; }); }}><Save className="size-3" /> Simpan</Button>}
                      {!r.isSystem && <Button size="icon-xs" variant="ghost" onClick={async () => { if (await confirmAction({ title: `Hapus role ${r.name}?`, danger: true, confirmText: "Hapus" })) await runWithFeedback(() => deleteRoleAction(r.id)); }}><Trash2 className="size-3" /></Button>}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g}>
                  <tr><td colSpan={roles.length + 1} className="pt-4 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{g}</td></tr>
                  {permissions.filter((p) => p.group === g).map((p) => (
                    <tr key={p.key} className="border-b border-dashed last:border-0">
                      <td className="py-1.5 pr-3"><code className="text-xs">{p.key}</code><div className="text-[11px] text-muted-foreground">{p.description}</div></td>
                      {roles.map((r) => (
                        <td key={r.id} className="text-center">
                          <Checkbox checked={r.key === "super_admin" || state[r.id].has(p.key)} disabled={r.key === "super_admin"} onCheckedChange={(c) => toggle(r.id, p.key, !!c)} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Role Baru</DialogTitle></DialogHeader>
          <FieldGroup>
            <Field><FieldLabel>Nama</FieldLabel><Input value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value, key: nr.key || e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_") })} /></Field>
            <Field><FieldLabel>Key</FieldLabel><Input value={nr.key} onChange={(e) => setNr({ ...nr, key: e.target.value })} /></Field>
            <Field><FieldLabel>Deskripsi</FieldLabel><Input value={nr.description} onChange={(e) => setNr({ ...nr, description: e.target.value })} /></Field>
          </FieldGroup>
          <DialogFooter><Button onClick={async () => { const ok = await runWithFeedback(() => saveRoleAction(null, { ...nr, permissions: ["dashboard.view", "task.view"] }), "Role dibuat"); if (ok) { setOpen(false); location.reload(); } }}>Buat</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
