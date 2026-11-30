"use client";
/**
 * MODUL       : src/components/ai/floating-assistant.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Tombol AI melayang di seluruh halaman (bagi user dengan aiassistant.use) + panel chat.
 */
import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { Bot, ExternalLink, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ChatPanel } from "@/components/ai/chat-panel";

export function FloatingAssistant() {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const [convId, setConvId] = useState<string | null>(null);
  const pathname = usePathname();
  if (pathname.startsWith("/ai")) return null; // halaman AI sudah punya chat sendiri
  return (
    <>
      <Button onClick={() => setOpen(true)} className="fixed right-5 bottom-5 z-40 size-12 rounded-full shadow-lg" size="icon" aria-label="Buka AI Assistant">
        <Bot className="size-5" />
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="flex-row items-center justify-between border-b px-4 py-3 pr-12">
            <SheetTitle className="flex items-center gap-2 text-base"><Bot className="size-4 text-primary" /> AI Assistant</SheetTitle>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon-sm" title="Percakapan baru" onClick={() => { setConvId(null); setSession((s) => s + 1); }}><Plus className="size-4" /></Button>
              <Button variant="ghost" size="icon-sm" asChild title="Buka halaman AI">
                <Link href={convId ? `/ai/${convId}` : "/ai"} onClick={() => setOpen(false)}><ExternalLink className="size-4" /></Link>
              </Button>
            </div>
          </SheetHeader>
          <div className="min-h-0 flex-1">
            <ChatPanel key={session} compact onConversation={setConvId} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
