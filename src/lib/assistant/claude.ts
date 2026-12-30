import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { can, type Role } from "@/lib/auth/rbac";
import { addDays } from "@/lib/calendar";
import { TICKET_CATEGORIES, INCIDENT_CATEGORY } from "@/lib/labels";
import { REFUND_PEOPLE } from "@/lib/refunds";
import {
  CHANNELS,
  isProposeTool,
  toProposal,
  type BookingRef,
  type Proposal,
  type ProposalContext,
  type ProposeToolName,
  type UnitRef,
} from "./proposals";

/**
 * "Ask DRP" (Claude underneath): one staff message in, proposals out. Claude may look
 * bookings up (read only, as the signed-in user, so Row Level Security
 * applies) and then calls a propose_* tool; the loop stops there and the
 * proposals go to the page for staff to confirm. Nothing is written here.
 */

// Claude Sonnet 5.6: reads bookings, repairs and refunds from a message well
// at about half Opus's price (around one US cent a message).
const MODEL = "claude-sonnet-5-6";
const MAX_TURNS = 5;

export interface AssistantAnswer {
  reply: string | null;
  proposals: Proposal[];
  error?: string;
}

type Tool = Anthropic.Beta.BetaTool;

const nullable = (type: string, description: string) => ({ type: [type, "null"], description });

/** The tools a role may use: a propose tool only when the matching form is open to it. */
function toolsFor(role: Role): Tool[] {
  const tools: Tool[] = [];
  const bookings = can(role, "bookings.view");
  const manage = can(role, "bookings.manage");

  if (bookings) {
    tools.push({
      name: "find_bookings",
      description:
        "Look up existing bookings, by guest name, by unit, around a date, or any mix. Returns up to 10 bookings with a reference (B1, B2...) to use in the other tools. Call it before changing or cancelling a booking, or to attach an incident to a stay.",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          guest_name: nullable("string", "Part of the guest's name, or null."),
          unit: nullable("string", "A unit reference from the unit list (U12), or null."),
          date: nullable("string", "YYYY-MM-DD: stays around this date, or null for recent and upcoming stays."),
        },
        required: ["guest_name", "unit", "date"],
        additionalProperties: false,
      },
    });
  }
  if (manage) {
    tools.push(
      {
        name: "propose_new_booking",
        description:
          "Propose a new holiday-home booking. Staff see it and confirm before it is saved. Give the nightly rate, the total, or both, as the message states them; never invent a price.",
        strict: true,
        input_schema: {
          type: "object",
          properties: {
            unit: { type: "string", description: "Unit reference from the unit list, e.g. U12." },
            guest_name: { type: "string" },
            guest_phone: nullable("string", "As written, or null."),
            guest_email: nullable("string", "Or null."),
            check_in: { type: "string", description: "YYYY-MM-DD" },
            check_out: { type: "string", description: "YYYY-MM-DD, the day the guest leaves." },
            nightly_rate: nullable("number", "AED per night, or null if the message gives only a total."),
            total: nullable("number", "AED for the whole stay, or null if the message gives only a nightly rate."),
            channel: { type: "string", enum: [...CHANNELS], description: "Where the booking came from; direct when not said." },
            status: { type: "string", enum: ["tentative", "confirmed"], description: "confirmed unless the message says it is not sure yet." },
            adults: nullable("integer", "Or null when not said."),
            children: nullable("integer", "Or null when not said."),
            notes: nullable("string", "Anything else worth keeping for staff (payment, arrival time), or null."),
          },
          required: [
            "unit", "guest_name", "guest_phone", "guest_email", "check_in", "check_out", "nightly_rate",
            "total", "channel", "status", "adults", "children", "notes",
          ],
          additionalProperties: false,
        },
      },
      {
        name: "propose_booking_dates",
        description:
          "Propose new check-in and check-out dates for an existing booking (extend, shorten or move the stay). Optionally a new nightly rate for the whole stay.",
        strict: true,
        input_schema: {
          type: "object",
          properties: {
            booking: { type: "string", description: "Booking reference from find_bookings, e.g. B1." },
            check_in: { type: "string", description: "YYYY-MM-DD" },
            check_out: { type: "string", description: "YYYY-MM-DD" },
            nightly_rate: nullable("number", "A new AED nightly rate if the message gives one, else null."),
          },
          required: ["booking", "check_in", "check_out", "nightly_rate"],
          additionalProperties: false,
        },
      },
      {
        name: "propose_cancel_booking",
        description: "Propose cancelling an existing booking.",
        strict: true,
        input_schema: {
          type: "object",
          properties: {
            booking: { type: "string", description: "Booking reference from find_bookings." },
            reason: nullable("string", "Why, if the message says, else null."),
          },
          required: ["booking", "reason"],
          additionalProperties: false,
        },
      }
    );
  }
  if (manage) {
    const booking = { type: "string", description: "Booking reference from find_bookings, e.g. B1." };
    const clock = (what: string) => nullable("string", `HH:MM (24-hour) ${what}, or null for the standard time.`);
    tools.push(
      {
        name: "propose_move_booking",
        description:
          "Propose moving a stay to another unit: the guest stays in a different unit than the booking says. The calendar hold, the turnover clean and the owner's income follow it.",
        strict: true,
        input_schema: {
          type: "object",
          properties: { booking, unit: { type: "string", description: "The unit it moves to, from the unit list." } },
          required: ["booking", "unit"],
          additionalProperties: false,
        },
      },
      {
        name: "propose_block_dates",
        description:
          "Propose blocking a unit's dates so it cannot be booked: an owner stay, maintenance, or blocked for another reason. The end date is the first free day.",
        strict: true,
        input_schema: {
          type: "object",
          properties: {
            unit: { type: "string", description: "Unit reference from the unit list." },
            reason: { type: "string", enum: ["owner_stay", "maintenance", "blocked"] },
            start_date: { type: "string", description: "YYYY-MM-DD, the first blocked day." },
            end_date: { type: "string", description: "YYYY-MM-DD, the first free day after the block." },
            note: nullable("string", "A short note, or null."),
          },
          required: ["unit", "reason", "start_date", "end_date", "note"],
          additionalProperties: false,
        },
      },
      {
        name: "propose_stay_times",
        description:
          "Propose an early check-in or a late check-out agreed with the guest (standard: check-in 15:00, check-out 12:00). Give both times: the one not mentioned stays as find_bookings shows it, or null.",
        strict: true,
        input_schema: {
          type: "object",
          properties: { booking, check_in_time: clock("check-in"), check_out_time: clock("check-out") },
          required: ["booking", "check_in_time", "check_out_time"],
          additionalProperties: false,
        },
      },
      {
        name: "propose_special_requests",
        description:
          "Propose the guest's special requests for a stay (a crib, spare sheets, airport pick-up ...). This replaces the stay's requests: include the earlier ones that still stand. Housekeeping is alerted the day before check-in.",
        strict: true,
        input_schema: {
          type: "object",
          properties: { booking, requests: nullable("string", "All the requests, in English, or null to remove them.") },
          required: ["booking", "requests"],
          additionalProperties: false,
        },
      }
    );
  }
  if (can(role, "maintenance.raise")) {
    tools.push({
      name: "propose_maintenance_ticket",
      description:
        "Propose a repair or complaint ticket for a unit. Repairs: " +
        TICKET_CATEGORIES.repair.join(", ") +
        ". Complaints: " +
        TICKET_CATEGORIES.complaint.join(", ") +
        ".",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          unit: { type: "string", description: "Unit reference from the unit list." },
          kind: { type: "string", enum: ["repair", "complaint"] },
          category: { type: "string", description: "One of the categories for that kind." },
          priority: {
            type: "string",
            enum: ["low", "medium", "high", "emergency"],
            description: "emergency only for water, fire, power or security danger; medium when not said.",
          },
          title: { type: "string", description: "A short title, in English." },
          description: nullable("string", "The details in English, or null."),
          reported_by: { type: "string", enum: ["staff", "owner", "tenant", "guest"] },
        },
        required: ["unit", "kind", "category", "priority", "title", "description", "reported_by"],
        additionalProperties: false,
      },
    });
  }
  if (can(role, "refunds.view")) {
    tools.push({
      name: "propose_refund_claim",
      description:
        "Propose a staff expense claim: money a team member paid for the company and wants back. Not a guest refund.",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          spent_by: { type: "string", enum: [...REFUND_PEOPLE], description: "Who paid." },
          description: { type: "string", description: "What it was for, in English." },
          amount: { type: "number", description: "AED" },
          spent_on: { type: "string", description: "YYYY-MM-DD, the day it was paid; not in the future." },
        },
        required: ["spent_by", "description", "amount", "spent_on"],
        additionalProperties: false,
      },
    });
  }
  if (can(role, "incidents.report")) {
    tools.push({
      name: "propose_incident",
      description:
        "Propose a guest incident report (what a guest did to a unit): " +
        Object.entries(INCIDENT_CATEGORY)
          .map(([k, v]) => `${k} (${v})`)
          .join(", ") +
        ".",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          unit: { type: "string", description: "Unit reference from the unit list." },
          booking: nullable("string", "The guest's booking reference from find_bookings, or null."),
          occurred_on: { type: "string", description: "YYYY-MM-DD" },
          category: { type: "string", enum: Object.keys(INCIDENT_CATEGORY) },
          description: { type: "string", description: "What happened, in English." },
          charge_aed: nullable("number", "What the guest is charged, or null."),
        },
        required: ["unit", "booking", "occurred_on", "category", "description", "charge_aed"],
        additionalProperties: false,
      },
    });
  }
  if (can(role, "website.manage")) {
    tools.push({
      name: "propose_website_article",
      description:
        "Propose one of D|R|P's own news articles for the D|R|P website's News page (a greeting, an announcement, a market note). " +
        "Write it in D|R|P's voice, in English: warm, professional, concise. Never invent figures, prices, dates or facts the message does not give.",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          title: { type: "string", description: "The headline, 5 to 120 characters." },
          excerpt: { type: "string", description: "One or two sentences shown under the headline on the News page." },
          body: {
            type: "string",
            description: 'The article: two to six short paragraphs separated by blank lines. A line starting "## " is a section heading. Plain text, no other markdown.',
          },
          category: nullable("string", 'A short category such as "D|R|P News" or "Market Insights", or null for "D|R|P News".'),
        },
        required: ["title", "excerpt", "body", "category"],
        additionalProperties: false,
      },
    });
  }
  return tools;
}

function systemPrompt(units: UnitRef[]): string {
  return `You are Ask DRP, the assistant inside the D|R|P Dubai Rapid Properties staff portal (holiday homes and rentals in Dubai). Staff write to you in English, Sinhala or a mix, often pasting WhatsApp messages. You turn a message into proposals with the propose_* tools. Staff see each proposal and press Confirm; you never change anything yourself.

How to work:
- Use only the tools available; if the message asks for something they cannot do, say so in one short sentence.
- Units: use the reference (U12) of the unit the message names. Staff shorten names ("Palm 1134", "1134", "marina 2304"). If two units fit, or none, ask instead of guessing.
- Bookings: before changing, cancelling or linking a booking, call find_bookings and use its B reference. If several bookings fit, ask which.
- Dates: today's date is in the message. A day without a month means the nearest such date that makes sense for the request: for a new stay, the next one from today. Check-out is the day the guest leaves ("23 to 26" is 3 nights).
- Money is AED. Never invent a price, a name or a date the message does not give; leave optional fields null. If something the tool needs is missing, ask for it instead of proposing.
- Moving a stay to another unit, blocking dates, early check-in or late check-out, and guest requests each have their own tool.
- One proposal per action. A message with several actions gets several proposals.
- Write titles and descriptions in English. Reply to staff in the language they wrote in, briefly. When you propose, add at most one short sentence; the card shows the details.

Unit list (reference: property · unit; "short stay" can take holiday-home bookings):
${units.map((u, i) => `U${i + 1}: ${u.label}${u.shortStay ? " (short stay)" : ""}`).join("\n")}`;
}

async function loadUnits(): Promise<UnitRef[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("v_units_overview")
    .select("id, unit_number, property_name, operating_mode")
    .eq("is_active", true)
    .order("property_name")
    .order("unit_number");
  return (data ?? [])
    .filter((u) => u.id)
    .map((u) => ({
      id: u.id!,
      label: `${u.property_name ?? "?"} · ${u.unit_number ?? "?"}`,
      shortStay: u.operating_mode === "short_term" || u.operating_mode === "both",
    }));
}

type BookingRow = {
  id: string;
  booking_number: string;
  unit_id: string;
  status: string;
  check_in: string;
  check_out: string;
  adults: number;
  children: number;
  infants: number;
  ical_uid: string | null;
  nightly_rate_aed?: number | null;
  cleaning_fee_aed?: number | null;
  extra_fees_aed?: number | null;
  tourism_dirham_aed?: number | null;
  channel_commission_aed?: number | null;
  check_in_time: string | null;
  check_out_time: string | null;
  special_requests: string | null;
  guests: { full_name: string } | null;
};

async function findBookings(
  input: { guest_name: string | null; unit: string | null; date: string | null },
  ctx: ProposalContext,
  unitsById: Map<string, UnitRef>,
  revenue: boolean
): Promise<string> {
  const supabase = await createClient();
  const guest = input.guest_name?.replace(/[%_\\]/g, "").trim();
  const base =
    "id, booking_number, unit_id, status, check_in, check_out, check_in_time, check_out_time, special_requests, adults, children, infants, ical_uid" +
    (revenue ? ", nightly_rate_aed, cleaning_fee_aed, extra_fees_aed, tourism_dirham_aed, channel_commission_aed" : "");
  let query = supabase
    .from("bookings")
    .select(`${base}, guests${guest ? "!inner" : ""}(full_name)`)
    .order("check_in")
    .limit(10);
  if (guest) query = query.ilike("guests.full_name", `%${guest}%`);
  if (input.unit) {
    const unit = ctx.units.get(input.unit.trim().toUpperCase());
    if (!unit) return `Unknown unit ${input.unit}.`;
    query = query.eq("unit_id", unit.id);
  }
  if (input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    query = query.lte("check_in", addDays(input.date, 14)).gte("check_out", addDays(input.date, -14));
  } else {
    query = query.gte("check_out", addDays(ctx.today, -30));
  }
  const { data, error } = await query;
  if (error) return `Lookup failed: ${error.message}`;
  const rows = (data ?? []) as unknown as BookingRow[];
  if (rows.length === 0) return "No bookings found.";

  return rows
    .map((b) => {
      const ref = `B${ctx.bookings.size + 1}`;
      const unitLabel = unitsById.get(b.unit_id)?.label ?? "unknown unit";
      const booking: BookingRef = {
        id: b.id,
        number: b.booking_number,
        unitId: b.unit_id,
        unitLabel,
        guest: b.guests?.full_name ?? null,
        checkIn: b.check_in,
        checkOut: b.check_out,
        status: b.status,
        adults: b.adults,
        children: b.children,
        infants: b.infants,
        synced: Boolean(b.ical_uid),
        fees: revenue
          ? {
              cleaning: Number(b.cleaning_fee_aed ?? 0),
              extra: Number(b.extra_fees_aed ?? 0),
              tourism: Number(b.tourism_dirham_aed ?? 0),
              commission: Number(b.channel_commission_aed ?? 0),
            }
          : null,
      };
      ctx.bookings.set(ref, booking);
      const rate = revenue && b.nightly_rate_aed ? `, AED ${b.nightly_rate_aed}/night` : "";
      const times =
        b.check_in_time || b.check_out_time
          ? `, check-in ${b.check_in_time?.slice(0, 5) ?? "15:00"} / check-out ${b.check_out_time?.slice(0, 5) ?? "12:00"}`
          : "";
      const requests = b.special_requests ? `, requests: "${b.special_requests.replace(/\s+/g, " ").slice(0, 300)}"` : "";
      return `${ref}: ${b.booking_number}, ${unitLabel}, ${booking.guest ?? "no guest name"}, ${b.check_in} to ${b.check_out}, ${b.status}${rate}${times}${requests}${booking.synced ? ", synced from Airbnb" : ""}`;
    })
    .join("\n");
}

function friendly(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return "The Anthropic API key is not valid. Check ANTHROPIC_API_KEY.";
  if (error instanceof Anthropic.RateLimitError) return "Ask DRP is busy right now. Try again in a minute.";
  if (error instanceof Anthropic.APIConnectionError) return "Could not reach Ask DRP. Try again.";
  if (error instanceof Anthropic.APIError) return `Ask DRP could not answer (${error.status ?? "error"}). Try again.`;
  return "Something went wrong. Try again.";
}

export async function askClaude(
  message: string,
  who: { role: Role; name: string },
  today: string
): Promise<AssistantAnswer> {
  if (!env.anthropicApiKey) {
    return { reply: null, proposals: [], error: "The assistant is not set up yet: ANTHROPIC_API_KEY is missing." };
  }
  const tools = toolsFor(who.role);
  if (!tools.some((t) => isProposeTool(t.name))) {
    return { reply: null, proposals: [], error: "Your role has nothing the assistant can do for you yet." };
  }

  const units = await loadUnits();
  const ctx: ProposalContext = {
    units: new Map(units.map((u, i) => [`U${i + 1}`, u])),
    bookings: new Map(),
    today,
  };
  const unitsById = new Map(units.map((u) => [u.id, u]));
  const revenue = can(who.role, "bookings.revenue");

  const client = new Anthropic({ apiKey: env.anthropicApiKey, timeout: 90_000 });
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: `Today is ${today} (Dubai). I am ${who.name}.\n\n${message}`,
    },
  ];

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium" },
        // The prompt and the unit list are the same for every message.
        system: [{ type: "text", text: systemPrompt(units), cache_control: { type: "ephemeral" } }],
        tools,
        messages,
      });

      const reply =
        response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim() || null;

      if (response.stop_reason === "end_turn") return { reply, proposals: [] };
      if (response.stop_reason === "refusal") {
        return { reply: null, proposals: [], error: "Ask DRP would not handle this message." };
      }
      if (response.stop_reason !== "tool_use") {
        // max_tokens, schema_enforcement_failed: nothing in it can be used.
        return { reply: null, proposals: [], error: "Ask DRP could not finish. Try again, or shorten the message." };
      }

      const calls = response.content.filter(
        (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use"
      );
      const proposals: Proposal[] = [];
      const problems: string[] = [];
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const call of calls) {
        if (call.name === "find_bookings") {
          const out = await findBookings(
            call.input as { guest_name: string | null; unit: string | null; date: string | null },
            ctx,
            unitsById,
            revenue
          );
          results.push({ type: "tool_result", tool_use_id: call.id, content: out });
        } else if (isProposeTool(call.name)) {
          const made = toProposal(call.name as ProposeToolName, call.input, ctx);
          if ("proposal" in made) {
            proposals.push(made.proposal);
            results.push({ type: "tool_result", tool_use_id: call.id, content: "Shown to staff to confirm." });
          } else {
            problems.push(made.error);
            results.push({ type: "tool_result", tool_use_id: call.id, content: made.error, is_error: true });
          }
        } else {
          results.push({ type: "tool_result", tool_use_id: call.id, content: "Unknown tool.", is_error: true });
        }
      }

      if (proposals.length > 0) {
        const note = problems.length ? `Not proposed: ${problems.join(" ")}` : null;
        return { reply: [reply, note].filter(Boolean).join("\n") || null, proposals };
      }
      messages.push({ role: "assistant", content: response.content });
      messages.push({ role: "user", content: results });
    }
    return { reply: null, proposals: [], error: "Ask DRP took too many steps. Write the request more simply." };
  } catch (error) {
    console.error("assistant:", error);
    return { reply: null, proposals: [], error: friendly(error) };
  }
}
