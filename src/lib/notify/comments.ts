import { createAdminClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { flushEmailsSoon } from "./flush";

const STAFF = ["super_admin", "property_manager", "agent", "maintenance"] as const;

/** The first line of a comment, short enough for a phone notification. */
function excerpt(note: string): string {
  const one = note.replace(/\s+/g, " ").trim();
  return one.length > 160 ? `${one.slice(0, 157)}…` : one;
}

/**
 * A comment on a repair, complaint or guest incident: a notification (the
 * bell, and pushed to phones) for the other staff on it - super admins, the
 * assignee or reporter, staff assigned to the unit or its property, and staff
 * who commented on it before (0089). Never the author, never owners or
 * tenants. A failure here is logged and never fails the comment.
 */
export async function notifyComment(c: {
  authorId: string;
  authorName: string | null;
  note: string;
  target:
    | { kind: "ticket"; id: string }
    | { kind: "incident"; id: string };
}): Promise<void> {
  if (!env.supabaseServiceRoleKey) return;
  try {
    const admin = createAdminClient();
    let unitId: string;
    let involved: (string | null)[] = [];
    let title: string;
    let link: string;
    let earlier: (string | null)[] = [];

    if (c.target.kind === "ticket") {
      const { data: t } = await admin
        .from("maintenance_requests")
        .select("id, ticket_number, title, kind, unit_id, assigned_to, raised_by")
        .eq("id", c.target.id)
        .maybeSingle();
      if (!t) return;
      unitId = t.unit_id;
      involved = [t.assigned_to, t.raised_by];
      title = `${t.kind === "complaint" ? "Complaint" : "Repair"} ${t.ticket_number}: comment from ${c.authorName ?? "staff"}`;
      link = `/maintenance/${t.id}`;
      const { data: prior } = await admin.from("maintenance_updates").select("author_id").eq("request_id", t.id).not("note", "is", null);
      earlier = (prior ?? []).map((p) => p.author_id);
      title = title.slice(0, 200);
      // The ticket's own words, so the reader knows which one.
      c = { ...c, note: `${t.title} - ${c.note}` };
    } else {
      const { data: i } = await admin
        .from("guest_incidents")
        .select("id, category, unit_id, reported_by")
        .eq("id", c.target.id)
        .maybeSingle();
      if (!i) return;
      unitId = i.unit_id;
      involved = [i.reported_by];
      const what = i.category.replace(/_/g, " ");
      title = `Guest incident (${what}): comment from ${c.authorName ?? "staff"}`;
      link = `/incidents/${i.id}`;
      const { data: prior } = await admin.from("guest_incident_updates").select("author_id").eq("incident_id", i.id).not("note", "is", null);
      earlier = (prior ?? []).map((p) => p.author_id);
    }

    const { data: unit } = await admin
      .from("units")
      .select("unit_number, property_id, properties(name)")
      .eq("id", unitId)
      .maybeSingle();
    const [{ data: staff }, { data: byUnit }, { data: byProperty }] = await Promise.all([
      admin.from("profiles").select("id, role").eq("is_active", true).in("role", [...STAFF]),
      admin.from("staff_unit_assignments").select("profile_id").eq("unit_id", unitId),
      unit ? admin.from("staff_property_assignments").select("profile_id").eq("property_id", unit.property_id) : Promise.resolve({ data: [] }),
    ]);
    const onIt = new Set<string>(
      [...involved, ...earlier, ...(byUnit ?? []).map((a) => a.profile_id), ...(byProperty ?? []).map((a) => a.profile_id)].filter(
        (id): id is string => Boolean(id)
      )
    );
    const recipients = (staff ?? [])
      .filter((p) => p.id !== c.authorId && (p.role === "super_admin" || onIt.has(p.id)))
      .map((p) => p.id);
    if (!recipients.length) return;

    const where = unit ? `${unit.properties?.name ?? ""} ${unit.unit_number}`.trim() : "";
    const body = excerpt(where ? `${where} · ${c.note}` : c.note);
    const { error } = await admin.from("notifications").insert(
      recipients.map((recipient_id) => ({
        recipient_id,
        kind: c.target.kind === "ticket" ? "ticket_comment" : "incident_comment",
        title,
        body,
        link,
        unit_id: unitId,
        ...(c.target.kind === "ticket" ? { ticket_id: c.target.id } : { incident_id: c.target.id }),
      }))
    );
    if (error) throw new Error(error.message);
    flushEmailsSoon();
  } catch (error) {
    console.error("[notify] comment notification failed:", error);
  }
}
