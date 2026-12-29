"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { env } from "@/lib/env";
import { rebuildWebsite } from "@/lib/website";
import { articleSlug } from "@/lib/website-articles";

export type ArticleValues = { title: string; excerpt: string; body: string; category: string; image: string; date: string };
export type ArticleState = { error?: string; success?: string; values?: ArticleValues; added?: number; url?: string };

const NOT_ALLOWED = "You do not have permission to edit the website news.";

const schema = z.object({
  title: z.string().trim().min(5, "Write a headline (at least 5 characters).").max(200),
  excerpt: z.string().trim().min(10, "Write a one or two sentence summary.").max(400),
  body: z.string().trim().min(20, "Write the article.").max(20000),
  category: z.string().trim().max(60),
  image: z.union([z.literal(""), z.string().trim().max(1000).regex(/^https:\/\/\S+$/, "The image must be a full https:// link.")]),
  date: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
});

/** Publishes one of D|R|P's own articles on the website: on /news, with its own page. */
export async function addArticle(_prev: ArticleState, formData: FormData): Promise<ArticleState> {
  const profile = await requireProfile();
  if (!can(profile.role, "website.manage")) return { error: NOT_ALLOWED };
  const raw = Object.fromEntries(["title", "excerpt", "body", "category", "image", "date"].map((k) => [k, String(formData.get(k) ?? "")]));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form.", values: raw as ArticleValues };
  const v = parsed.data;

  const supabase = await createClient();
  const base = articleSlug(v.title);
  // A second article with the same headline gets "-2", "-3" ...
  const { data: taken } = await supabase.from("website_articles").select("slug").like("slug", `${base}%`);
  const used = new Set((taken ?? []).map((t) => t.slug));
  let slug = base;
  for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;

  const { error } = await supabase.from("website_articles").insert({
    slug,
    title: v.title,
    excerpt: v.excerpt,
    body: v.body,
    ...(v.category ? { category: v.category } : {}),
    image_url: v.image || null,
    ...(v.date ? { published_on: v.date } : {}),
    created_by: profile.id,
  });
  if (error) {
    if (/website_articles/.test(error.message) && /exist|relation|schema cache/i.test(error.message))
      return { error: "The database is not up to date yet: migration 0090 has to be applied.", values: v };
    return { error: error.message, values: v };
  }
  const rebuild = await rebuildWebsite();
  revalidatePath("/website/news");
  const url = `${env.websiteUrl.replace(/\/+$/, "")}/magazine/${slug}`;
  return {
    added: Date.now(),
    url,
    success: rebuild.started
      ? `Published "${v.title}". The website is rebuilding; it appears on /news in a few minutes.`
      : `Published "${v.title}". It appears on /news with the website's next build.`,
  };
}

export async function deleteArticle(id: string): Promise<{ error?: string }> {
  const profile = await requireProfile();
  if (!can(profile.role, "website.manage")) return { error: NOT_ALLOWED };
  if (!z.string().uuid().safeParse(id).success) return { error: "Article not found." };
  const supabase = await createClient();
  const { error } = await supabase.from("website_articles").delete().eq("id", id);
  if (error) return { error: error.message };
  await rebuildWebsite();
  revalidatePath("/website/news");
  return {};
}
