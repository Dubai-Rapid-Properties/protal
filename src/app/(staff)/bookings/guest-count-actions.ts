"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";

export interface GuestCountState {
  error?: string;
  success?: string;
}

const schema = z
  .object({
    bookingId: z.string().uuid(),
    adults: z.coerce.number().int().min(0).max(30),
    children: z.coerce.number().int().min(0).max(30).default(0),
    infants: z.coerce.number().int().min(0).max(10).default(0),
  })
  .refine((v) => v.adults + v.children > 0, { message: "At least one guest." });

/**
 * The number of guests on a stay, from the "Guests missing" page.
 * Unlike Edit stay it works on stays synced from a calendar: only the count
 * changes, never the dates the feed owns.
 */
export async function setGuestCount(_prev: GuestCountState, formData: FormData): Promise<GuestCountState> {
  const profile = await requireProfile();
  if (!can(profile.role, "bookings.manage")) return { error: "You do not have permission to change bookings." };
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the numbers." };
  const { bookingId, adults, children, infants } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bookings")
    .update({ adults, children, infants, guest_count_known: true })
    .eq("id", bookingId)
    .select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "This booking could not be changed." };

  revalidatePath("/bookings/guests-missing");
  revalidatePath(`/bookings/${bookingId}`);
  return { success: "Saved" };
}
