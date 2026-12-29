import { requirePortalProfile } from "@/lib/auth/session";
import { PageHeader } from "@/components/domain/shared";
import { env } from "@/lib/env";
import { AssistantBox } from "./assistant-box";

export const metadata = { title: "Ask Claude" };

export default async function AssistantPage() {
  await requirePortalProfile("admin");
  const ready = Boolean(env.anthropicApiKey);
  return (
    <>
      <PageHeader
        title="Ask Claude"
        description="Describe what happened in a message, in English or Sinhala. Claude fills it in; you check it and confirm."
      />
      {!ready && (
        <p className="mx-auto mb-5 max-w-3xl rounded-xl bg-[var(--warning)]/15 p-3 text-sm">
          The assistant is not set up yet: add the ANTHROPIC_API_KEY secret to the Cloudflare Worker.
        </p>
      )}
      <AssistantBox ready={ready} />
    </>
  );
}
