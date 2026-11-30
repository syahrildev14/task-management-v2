import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <FileQuestion className="size-12 text-muted-foreground" />
      <h1 className="text-2xl font-semibold">Halaman tidak ditemukan</h1>
      <p className="max-w-md text-sm text-muted-foreground">Data yang Anda cari tidak ada, sudah dihapus, atau Anda tidak memiliki akses.</p>
      <Button asChild><Link href="/">Ke beranda</Link></Button>
    </div>
  );
}
