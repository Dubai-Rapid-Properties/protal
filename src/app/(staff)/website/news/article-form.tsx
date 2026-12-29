"use client";

import * as React from "react";
import { useActionState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FormError, FormSection, SubmitBar, TextAreaField, TextField } from "@/components/domain/form";
import { Button } from "@/components/ui/button";
import { addArticle, deleteArticle, type ArticleState } from "./article-actions";

/** One of D|R|P's own articles: a headline, a summary and the article, with a page of its own on the website. */
export function ArticleForm() {
  const [state, action] = useActionState<ArticleState, FormData>(addArticle, {});
  React.useEffect(() => {
    if (state.success) toast.success(state.success);
  }, [state]);
  const v = state.success ? undefined : state.values;

  return (
    <form key={state.added ?? 0} action={action} className="space-y-5">
      <FormError message={state.error} />
      <FormSection
        title="Write a D|R|P article"
        description="News from D|R|P itself: a New Year message, a market note, a new service. It appears on /news with a page of its own. Ask DRP can write one for you too."
        columns={1}
      >
        <TextField name="title" label="Headline" required defaultValue={v?.title} placeholder="Happy New Year 2027 from D|R|P" />
        <TextAreaField name="excerpt" label="Summary" required rows={2} defaultValue={v?.excerpt} hint="One or two sentences, shown on /news under the headline." />
        <TextAreaField
          name="body"
          label="Article"
          required
          rows={10}
          defaultValue={v?.body}
          hint='Leave a blank line between paragraphs. A line starting "## " is a heading.'
        />
        <TextField name="category" label="Category" defaultValue={v?.category} placeholder="D|R|P News" />
        <TextField name="image" label="Image link (optional)" type="url" placeholder="https://…" defaultValue={v?.image} hint="Blank: a photo of Dubai from the website." />
        <TextField name="date" label="Date (optional)" type="date" defaultValue={v?.date} hint="Blank: today." />
      </FormSection>
      <div className="flex justify-end">
        <SubmitBar label="Publish on the website" />
      </div>
    </form>
  );
}

export function DeleteArticleButton({ id, title }: { id: string; title: string }) {
  const [pending, start] = React.useTransition();
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() => {
        if (!confirm(`Remove "${title}" from the website?`)) return;
        start(async () => {
          const result = await deleteArticle(id);
          if (result.error) toast.error(result.error);
          else toast.success("Removed. The website is rebuilding.");
        });
      }}
    >
      <Trash2 className="size-4" />
      {pending ? "Removing…" : "Remove"}
    </Button>
  );
}
