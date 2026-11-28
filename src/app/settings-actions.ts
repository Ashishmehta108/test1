"use server";

import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { THEME_COOKIE } from "@/lib/theme";
import { settingsSchema } from "@/lib/user-settings";

export type SettingsState = { error?: string; field?: string; saved?: number };

/** Saves the settings page. Returns { saved } (a time stamp, so the page can show "Saved") or { error, field }. */
export async function saveSettings(_prev: SettingsState, form: FormData): Promise<SettingsState> {
  const user = await requireUser();
  const parsed = settingsSchema(form);
  if (!parsed.ok) return { error: parsed.error, field: parsed.field };
  const db = await getDb();
  await db.update(users).set(parsed.value).where(eq(users.id, user.id));
  revalidatePath("/", "layout");
  return { saved: Date.now() };
}

/** Finishes the first-time setup: theme cookie, settings and "done" in one update, then on to the app. */
export async function completeOnboarding(form: FormData) {
  const user = await requireUser();
  const parsed = settingsSchema(form);
  if (!parsed.ok) redirect("/onboarding");
  const theme = form.get("theme");
  const jar = await cookies();
  // Same cookie the theme switch in the menu writes: "system" simply has no cookie.
  if (theme === "light" || theme === "dark") {
    jar.set(THEME_COOKIE, theme, { path: "/", maxAge: 31_536_000, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  } else {
    jar.delete(THEME_COOKIE);
  }
  const db = await getDb();
  await db.update(users).set({ ...parsed.value, onboardedAt: new Date() }).where(eq(users.id, user.id));
  revalidatePath("/", "layout");
  redirect("/?welcome=1");
}
