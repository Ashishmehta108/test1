"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { sendMorningList } from "@/lib/morning-reminder";
import { postToSlack, slackIsSetUp } from "@/lib/slack";

function done(ok: boolean, message: string): never {
  const qs = new URLSearchParams({ slack: ok ? "ok" : "no", msg: message.slice(0, 200) });
  redirect(`/team?${qs}`);
}

export async function sendSlackTest() {
  await requireAdmin();
  if (!slackIsSetUp()) done(false, "Slack isn't set up yet. Follow the steps above first");
  const text = "Hello from Open Tracker. Follow-up reminders will show up here each morning.";
  const r = await postToSlack([{ type: "section", text: { type: "mrkdwn", text } }], text);
  if (r.ok) done(true, "Sent to Slack.");
  done(false, `Slack didn't accept it: ${r.error}.`);
}

export async function sendSlackToday() {
  await requireAdmin();
  if (!slackIsSetUp()) done(false, "Slack isn't set up yet. Follow the steps above first");
  const r = await sendMorningList(await getDb());
  if (r.error) done(false, `Slack didn't accept it: ${r.error}.`);
  if (!r.posted) done(true, "Nothing is due today, so nothing was sent.");
  done(true, `Sent to Slack: ${r.items} ${r.items === 1 ? "follow-up" : "follow-ups"} for ${r.people} ${r.people === 1 ? "person" : "people"}.`);
}
