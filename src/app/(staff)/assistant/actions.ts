"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePortalProfile } from "@/lib/auth/session";
import { isStaff } from "@/lib/auth/rbac";
import { dubaiToday } from "@/lib/calendar";
import { askClaude, type AssistantAnswer } from "@/lib/assistant/claude";
import type { Json } from "@/lib/db/database.types";

export type AskResult = AssistantAnswer & { logId?: string };

const messageSchema = z.string().trim().min(2, "Write what you want done.").max(4000, "Keep the message under 4000 characters.");

/**
 * Sends a staff message to Claude and returns what it proposes. Nothing is
 * saved but the message itself (0087): each proposal is saved only when
 * staff confirm it, through the usual server action.
 */
export async function askAssistant(message: string): Promise<AskResult> {
  const profile = await requirePortalProfile("admin");
  if (!isStaff(profile.role)) return { reply: null, proposals: [], error: "Only staff can use the assistant." };
  const parsed = messageSchema.safeParse(message);
  if (!parsed.success) return { reply: null, proposals: [], error: parsed.error.issues[0]?.message };

  const answer = await askClaude(
    parsed.data,
    { role: profile.role, name: profile.full_name || profile.email || "a staff member" },
    dubaiToday()
  );

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("assistant_messages")
    .insert({
      user_id: profile.id,
      message: parsed.data,
      reply: answer.error ?? answer.reply,
      proposals: answer.proposals as unknown as Json,
    })
    .select("id")
    .single();
  // Without the log table (0087 not applied yet) the assistant still works.
  if (error) console.error("assistant log:", error.message);
  return { ...answer, logId: data?.id };
}

const outcomeSchema = z.object({
  logId: z.string().uuid(),
  kind: z.string().max(40),
  ok: z.boolean(),
  result: z.string().max(500),
});

/** Notes on the message what a Confirm did. */
export async function recordAssistantOutcome(outcome: z.infer<typeof outcomeSchema>): Promise<void> {
  const profile = await requirePortalProfile("admin");
  const parsed = outcomeSchema.safeParse(outcome);
  if (!parsed.success) return;
  const { logId, ...rest } = parsed.data;
  const supabase = await createClient();
  const { data } = await supabase
    .from("assistant_messages")
    .select("outcomes")
    .eq("id", logId)
    .eq("user_id", profile.id)
    .maybeSingle();
  if (!data) return;
  const outcomes = Array.isArray(data.outcomes) ? data.outcomes : [];
  await supabase
    .from("assistant_messages")
    .update({ outcomes: [...outcomes, { ...rest, at: new Date().toISOString() }] as Json })
    .eq("id", logId);
}
