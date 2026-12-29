-- ============================================================================
-- D|R|P PMS - 0090 D|R|P's own articles on the website
--
-- News the team writes itself (a New Year message, a market note, a new
-- service): its headline, a short summary and the article, shown on /news of
-- the D|R|P website with a page of its own at /magazine/<slug>. Written under
-- Website -> News, or by Ask DRP and confirmed there. The website reads them
-- from /api/public/articles when it builds, next to the stories from other
-- publications (website_news, 0064).
--
-- Staff read them; super admins, property managers, agents and marketing
-- write and remove them (pms.can_edit_listings, 0028).
-- ============================================================================

create table website_articles (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 120),
  title        text not null check (length(btrim(title)) between 5 and 200),
  excerpt      text not null check (length(btrim(excerpt)) between 10 and 400),
  -- Paragraphs split by blank lines; a line starting "## " is a heading.
  body         text not null check (length(btrim(body)) between 20 and 20000),
  category     text not null default 'D|R|P News' check (length(btrim(category)) between 2 and 60),
  author       text not null default 'D|R|P Team' check (length(btrim(author)) between 2 and 80),
  image_url    text check (image_url is null or (image_url ~ '^https://' and length(image_url) <= 1000)),
  published_on date not null default ((now() at time zone 'Asia/Dubai')::date),
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);

create index website_articles_date_idx on website_articles(published_on desc, created_at desc);

comment on table website_articles is
  'D|R|P''s own articles for /news and /magazine/<slug> on the website, written under Website -> News and read by /api/public/articles.';

alter table website_articles enable row level security;

create policy website_articles_read on website_articles
  for select to authenticated using (pms.is_staff());

create policy website_articles_insert on website_articles
  for insert to authenticated with check (pms.can_edit_listings());

create policy website_articles_delete on website_articles
  for delete to authenticated using (pms.can_edit_listings());

grant select, insert, delete on website_articles to authenticated;
grant all on website_articles to service_role;
