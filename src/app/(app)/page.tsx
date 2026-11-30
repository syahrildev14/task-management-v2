import { redirect } from "next/navigation";
import { requirePageAuth } from "@/server/auth/session";

/** Beranda: manager ke dashboard, member ke My Day. */
export default async function Home() {
  const ctx = await requirePageAuth();
  redirect(ctx.permissions.has("dashboard.viewAll") ? "/dashboard" : "/my-day");
}
