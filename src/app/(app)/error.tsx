"use client";
import { Button } from "@/components/ui/button";

export default function ErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center">
      <h2 className="text-lg font-semibold">Terjadi kesalahan</h2>
      <p className="max-w-md text-sm text-muted-foreground">{error.message?.length < 200 ? error.message : "Gagal memuat halaman."}</p>
      <Button onClick={reset}>Coba lagi</Button>
    </div>
  );
}
