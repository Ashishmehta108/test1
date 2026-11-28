import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { sendMorningList } from "@/lib/morning-reminder";

export const dynamic = "force-dynamic";

/** Runs every morning (see vercel.json). Vercel adds the secret by itself when CRON_SECRET is set. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const r = await sendMorningList(await getDb());
  return NextResponse.json({ posted: r.posted, people: r.people, items: r.items, ...(r.error ? { error: r.error } : {}) });
}
