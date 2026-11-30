import Link from "next/link";
import { ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Akses ditolak" };

export default function Unauthorized() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <ShieldX className="size-12 text-destructive" />
      <h1 className="text-2xl font-semibold">Akses ditolak</h1>
      <p className="max-w-md text-sm text-muted-foreground">Anda tidak memiliki izin untuk membuka halaman ini. Hubungi administrator bila Anda membutuhkan akses.</p>
      <Button asChild><Link href="/my-day">Kembali ke My Day</Link></Button>
    </div>
  );
}
