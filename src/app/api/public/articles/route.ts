import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { toWebsiteArticle } from "@/lib/website-articles";

/**
 * GET /api/public/articles - D|R|P's own articles for /news and /magazine/<slug> on the website
 * (Website -> News), newest first. The website reads it when it builds (scripts/sync-news.mjs).
 * Public by design: the articles are published on the website.
 */
export const dynamic = "force-dynamic";

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
};

export async function GET() {
  const { data, error } = await createAdminClient()
    .from("website_articles")
    .select("*")
    .order("published_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    return NextResponse.json({ error: "The articles are temporarily unavailable." }, { status: 503, headers: HEADERS });
  }
  return NextResponse.json((data ?? []).map(toWebsiteArticle), { headers: HEADERS });
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: HEADERS });
}
