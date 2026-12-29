import type { Tables } from "@/lib/db/database.types";

/** As the website's data/news.ts has it (NewsArticle), less the picture it chooses itself when there is none. */
export type WebsiteArticle = {
  slug: string;
  category: string;
  title: string;
  excerpt: string;
  /** ISO date */
  date: string;
  author: string;
  readMinutes: number;
  image: string | null;
  alt: string;
  body: { heading?: string; paragraphs: string[] }[];
};

/** "Happy New Year 2027 from D|R|P!" -> "happy-new-year-2027-from-d-r-p" */
export function articleSlug(title: string): string {
  return (
    title
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 90)
      .replace(/-+$/, "") || "article"
  );
}

/** Paragraphs split by blank lines; a line starting "## " opens a section with that heading. */
export function articleSections(body: string): WebsiteArticle["body"] {
  const sections: WebsiteArticle["body"] = [{ paragraphs: [] }];
  for (const block of body.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    for (const piece of block.split(/\n(?=##\s)/)) {
      const text = piece.trim();
      if (!text) continue;
      const heading = text.match(/^##\s+(.+?)(?:\n|$)/);
      if (heading) {
        const rest = text.slice(heading[0].length).trim();
        sections.push({ heading: heading[1].trim(), paragraphs: rest ? [rest.replace(/\s*\n\s*/g, " ")] : [] });
      } else {
        sections[sections.length - 1].paragraphs.push(text.replace(/\s*\n\s*/g, " "));
      }
    }
  }
  return sections.filter((s) => s.heading || s.paragraphs.length);
}

export const toWebsiteArticle = (row: Tables<"website_articles">): WebsiteArticle => {
  const words = `${row.title} ${row.excerpt} ${row.body}`.split(/\s+/).length;
  return {
    slug: row.slug,
    category: row.category,
    title: row.title,
    excerpt: row.excerpt,
    date: row.published_on,
    author: row.author,
    readMinutes: Math.max(1, Math.round(words / 220)),
    image: row.image_url,
    alt: row.title,
    body: articleSections(row.body),
  };
};
