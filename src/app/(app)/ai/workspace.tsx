"use client";
/** MODUL : src/app/(app)/ai/workspace.tsx — layout halaman AI: daftar riwayat percakapan + panel chat. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageSquare, Plus, Settings, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChatPanel } from "@/components/ai/chat-panel";
import { deleteConversationAction } from "@/actions/ai";
import { confirmAction, runWithFeedback } from "@/lib/swal";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type Conv = { id: string; title: string; updatedAt: string };
type Status = { configured: boolean; provider?: string; model?: string };

export function AiWorkspace({ conversations, activeId, status, canManage }: { conversations: Conv[]; activeId: string | null; status: Status; canManage: boolean }) {
  const router = useRouter();
  if (!status.configured) {
    return (
      <Card className="mx-auto mt-10 max-w-lg p-6 text-center">
        <h2 className="text-lg font-semibold">AI Assistant belum dikonfigurasi</h2>
        <p className="mt-1 text-sm text-muted-foreground">Administrator perlu menambahkan provider AI (OpenAI / Anthropic / endpoint kompatibel).</p>
        {canManage && <Button className="mx-auto mt-4 w-fit" asChild><Link href="/settings/ai"><Settings className="size-4" /> Atur AI Provider</Link></Button>}
      </Card>
    );
  }
  return (
    <div className="grid h-[calc(100vh-7.5rem)] gap-4 lg:grid-cols-[260px_1fr]">
      <Card className="hidden min-h-0 flex-col gap-0 p-0 lg:flex">
        <div className="border-b p-2"><Button className="w-full" asChild><Link href="/ai"><Plus className="size-4" /> Percakapan baru</Link></Button></div>
        <div className="thin-scroll flex-1 overflow-y-auto p-2">
          {conversations.length === 0 && <p className="p-3 text-xs text-muted-foreground">Belum ada riwayat.</p>}
          {conversations.map((c) => (
            <div key={c.id} className={cn("group flex items-center gap-1 rounded-md px-2 py-1.5 hover:bg-muted", c.id === activeId && "bg-muted")}>
              <Link href={`/ai/${c.id}`} className="flex min-w-0 flex-1 items-start gap-2">
                <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0"><span className="line-clamp-1 text-sm">{c.title}</span><span className="text-[11px] text-muted-foreground">{relativeTime(c.updatedAt)}</span></span>
              </Link>
              <Button size="icon-xs" variant="ghost" className="opacity-0 group-hover:opacity-100" onClick={async () => { if (await confirmAction({ title: "Hapus percakapan?", danger: true, confirmText: "Hapus" })) { if (await runWithFeedback(() => deleteConversationAction(c.id))) router.push("/ai"); } }}><Trash2 className="size-3" /></Button>
            </div>
          ))}
        </div>
        <div className="border-t p-2 text-[11px] text-muted-foreground">{status.provider} · {status.model}</div>
      </Card>
      <Card className="min-h-0 gap-0 p-0">
        <ChatPanel key={activeId ?? "new"} conversationId={activeId} onConversation={(id) => router.replace(`/ai/${id}`)} />
      </Card>
    </div>
  );
}
