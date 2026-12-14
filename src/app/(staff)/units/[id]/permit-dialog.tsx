"use client";

import * as React from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { FilePlus2, FileText, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/domain/form";
import type { Tables } from "@/lib/db/database.types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addPermit, deletePermit, updatePermit, type PermitActionState } from "../../bookings/actions";
import { getDocumentUrl, prepareDocumentUpload, uploadDocument } from "@/app/documents/actions";
import { createClient } from "@/lib/supabase/client";
import { uploadErrorMessage } from "@/lib/upload-error";
import { parsePermitText, type PermitFields } from "@/lib/det-permit";

/** Form field for each detail read from the permit's PDF. */
const FIELD_NAMES: Record<keyof PermitFields, string> = {
  permitNumber: "permitNumber",
  classification: "classification",
  issuedOn: "issuedOn",
  expiresOn: "expiresOn",
  operatorName: "operatorName",
  operatorLicenceNumber: "operatorLicenceNumber",
  nocReference: "nocReference",
};

const FIELD_LABELS: Record<keyof PermitFields, string> = {
  permitNumber: "permit number",
  classification: "classification",
  issuedOn: "issue date",
  expiresOn: "expiry date",
  operatorName: "operator",
  operatorLicenceNumber: "operator licence",
  nocReference: "NOC reference",
};

/** The text of a PDF, read in the browser. The reader is loaded only when a PDF is chosen. */
async function pdfText(file: File): Promise<string> {
  const { getDocumentProxy, extractText } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

/**
 * Files the permit's PDF (or photo) in the vault against the permit, so it is on
 * the unit's Documents tab and one click from the permit row. It carries no
 * expiry: the permit itself feeds the compliance calendar, and a dated copy
 * would raise every renewal alert twice.
 */
async function filePermitDocument(
  file: File,
  permitId: string,
  unitId: string,
  saved: { permitNumber: string; issuedOn: string; expiresOn: string }
): Promise<string | null> {
  const target = await prepareDocumentUpload({
    entityKind: "permit",
    entityId: permitId,
    fileName: file.name,
    size: file.size,
    type: file.type,
  });
  if ("error" in target) return target.error;
  const { error } = await createClient()
    .storage.from(target.bucket)
    .upload(target.path, file, { cacheControl: "3600", upsert: false, contentType: file.type || undefined });
  if (error) return `${file.name} was not uploaded: ${error.message}`;
  const data = new FormData();
  data.set("entityKind", "permit");
  data.set("entityId", permitId);
  data.set("unitId", unitId);
  data.set("kind", "det_permit");
  data.set("title", `DET permit ${saved.permitNumber} (${saved.issuedOn} to ${saved.expiresOn})`);
  data.set("referenceNumber", saved.permitNumber);
  data.set("issuedOn", saved.issuedOn);
  data.set("isOwnerVisible", "on");
  data.set("storagePath", target.path);
  data.set("bucket", target.bucket);
  data.set("fileName", file.name);
  const result = await uploadDocument({}, data);
  return result.error ?? null;
}

/** Opens a permit's filed PDF. */
export function PermitFileButton({ documentId }: { documentId: string }) {
  const [opening, setOpening] = React.useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
      disabled={opening}
      onClick={async () => {
        setOpening(true);
        try {
          const url = await getDocumentUrl(documentId);
          if (url) window.open(url, "_blank", "noopener");
          else toast.error("The permit's file could not be opened.");
        } finally {
          setOpening(false);
        }
      }}
    >
      <FileText className="size-3.5" />
      {opening ? "Opening…" : "File"}
    </button>
  );
}

const STATUSES = [
  { value: "active", label: "Active" },
  { value: "pending", label: "Pending (applied, not issued)" },
  { value: "expired", label: "Expired" },
  { value: "suspended", label: "Suspended" },
  { value: "cancelled", label: "Cancelled" },
  { value: "draft", label: "Draft" },
];

function Submit({ busy }: { busy?: string | false }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || !!busy}>
      {pending ? "Saving…" : busy || "Save permit"}
    </Button>
  );
}

/**
 * Records a DET permit, or - given `permit` - edits one already recorded.
 * `trigger` replaces the default button, so a permit's row can open it.
 */
export function PermitDialog({
  unitId,
  hasPermit = false,
  permit,
  latest,
  trigger,
}: {
  unitId: string;
  hasPermit?: boolean;
  permit?: Tables<"holiday_home_permits">;
  /** For a renewal: the unit's latest permit, whose number and operator a renewal keeps. */
  latest?: Tables<"holiday_home_permits">;
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const [removing, startRemove] = React.useTransition();
  const formRef = React.useRef<HTMLFormElement>(null);
  const [reading, setReading] = React.useState(false);
  const [readNote, setReadNote] = React.useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  // What the PDF filled in. React resets the form after each save; these keep it filled.
  const [filled, setFilled] = React.useState<PermitFields>({});
  // The chosen file, read when the save runs (the action is made once per permit).
  const fileRef = React.useRef<File | null>(null);

  const submit = React.useMemo(() => {
    const save = permit ? updatePermit.bind(null, permit.id, unitId) : addPermit.bind(null, unitId);
    return async (prev: PermitActionState, data: FormData): Promise<PermitActionState & { fileError?: string }> => {
      const result = await save(prev, data);
      const chosen = fileRef.current;
      if (!result.success || !result.permitId || !chosen) return result;
      // The permit is saved; now its file. A failed upload does not undo the permit.
      const saved = {
        permitNumber: String(data.get("permitNumber") ?? "").trim(),
        issuedOn: String(data.get("issuedOn") ?? ""),
        expiresOn: String(data.get("expiresOn") ?? ""),
      };
      try {
        const fileError = await filePermitDocument(chosen, result.permitId, unitId, saved);
        return fileError ? { ...result, fileError } : result;
      } catch (err) {
        return { ...result, fileError: uploadErrorMessage(chosen.name, err) };
      }
    };
  }, [permit, unitId]);
  const [state, action] = useActionState(submit, {});

  React.useEffect(() => {
    if (!state.success) return;
    toast.success(state.success);
    if (state.fileError) toast.error(`The permit is saved, but its file was not: ${state.fileError}`);
    setOpen(false);
  }, [state]);

  /** Starts each opening of the dialog afresh. */
  const openChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      fileRef.current = null;
      setFilled({});
      setReadNote(null);
    }
  };

  /** Reads the chosen PDF and fills in what it finds. A photo is only filed. */
  async function choose(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0] ?? null;
    fileRef.current = chosen;
    setReadNote(null);
    if (!chosen) return;
    const isPdf = chosen.type === "application/pdf" || /\.pdf$/i.test(chosen.name);
    if (!isPdf) {
      setReadNote({
        tone: "warn",
        text: "A photo is filed with the permit, but its details cannot be read. Fill them in below.",
      });
      return;
    }
    setReading(true);
    try {
      const found = parsePermitText(await pdfText(chosen));
      const keys = (Object.keys(found) as (keyof PermitFields)[]).filter((k) => found[k]);
      const form = formRef.current;
      for (const key of keys) {
        const input = form?.elements.namedItem(FIELD_NAMES[key]);
        if (input instanceof HTMLInputElement) input.value = found[key] as string;
      }
      setFilled(found);
      if (keys.length === 0) {
        setReadNote({
          tone: "warn",
          text: "Nothing could be read from this PDF (a scan has no text). It will be filed with the permit; fill in the details below.",
        });
      } else {
        const missing = (["permitNumber", "issuedOn", "expiresOn"] as const).filter((k) => !found[k]);
        setReadNote({
          tone: missing.length ? "warn" : "ok",
          text:
            `Filled from the PDF: ${keys.map((k) => FIELD_LABELS[k]).join(", ")}. Check them before saving.` +
            (missing.length ? ` Not found: ${missing.map((k) => FIELD_LABELS[k]).join(", ")}.` : ""),
        });
      }
    } catch {
      setReadNote({
        tone: "warn",
        text: "This PDF could not be read. It will be filed with the permit; fill in the details below.",
      });
    } finally {
      setReading(false);
    }
  }

  // A renewal starts from the latest permit: DET keeps the number and the operator.
  const base = permit ?? latest;
  const value = (key: keyof PermitFields, fromPermit: string | null | undefined) =>
    filled[key] ?? fromPermit ?? "";

  const remove = () => {
    if (!permit) return;
    if (!confirm(`Remove permit ${permit.permit_number}? Use this only for a permit recorded by mistake.`)) return;
    startRemove(async () => {
      const result = await deletePermit(permit.id, unitId);
      if (result.error) toast.error(result.error);
      else {
        toast.success(result.success ?? "Permit removed.");
        setOpen(false);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={openChange}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm">
            <FilePlus2 className="size-4" />
            {hasPermit ? "Add renewal" : "Add permit"}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form ref={formRef} action={action}>
          <DialogHeader>
            <DialogTitle>
              {permit ? `Permit ${permit.permit_number}` : hasPermit ? "Record a permit renewal" : "Record the DET permit"}
            </DialogTitle>
            <DialogDescription>
              As issued by Dubai&apos;s Department of Economy and Tourism. Bookings are
              accepted only while a permit covers the check-in date.
              {!permit && hasPermit && " A renewal keeps the permit number; enter its new dates."}
            </DialogDescription>
          </DialogHeader>

          <div className="my-4 grid gap-4 sm:grid-cols-2">
            <FormError message={state.error} />
            <div className="space-y-1.5 rounded-lg border border-dashed border-[var(--border)] p-3 sm:col-span-2">
              <Label htmlFor="permitFile">Permit PDF {permit ? "(to file a copy with this permit)" : ""}</Label>
              <Input
                id="permitFile"
                type="file"
                // No name: the file is filed after the permit is saved, not sent with the form.
                accept=".pdf,.jpg,.jpeg,.png,.webp,.heic"
                onChange={choose}
                disabled={reading}
              />
              <p
                className={
                  readNote?.tone === "warn"
                    ? "text-xs font-medium text-[var(--foreground)]"
                    : "text-xs text-[var(--muted-foreground)]"
                }
              >
                {reading
                  ? "Reading the PDF…"
                  : readNote?.text ??
                    "Upload the permit PDF from DET: its details are filled in below, and the file is kept with the permit."}
              </p>
            </div>
            <TextField
              name="permitNumber"
              label="Permit number"
              required
              placeholder="e.g. MAR-ZUM-KYUPC"
              defaultValue={value("permitNumber", base?.permit_number)}
            />
            <TextField
              name="classification"
              label="Classification"
              placeholder="e.g. Standard"
              defaultValue={value("classification", base?.det_classification)}
            />
            <TextField
              name="issuedOn"
              label="Issued on"
              type="date"
              required
              defaultValue={value("issuedOn", permit?.issued_on)}
            />
            <TextField
              name="expiresOn"
              label="Expires on"
              type="date"
              required
              defaultValue={value("expiresOn", permit?.expires_on)}
            />
            {permit && (
              <SelectField name="status" label="Status" required defaultValue={permit.status} options={STATUSES} />
            )}
            <TextField
              name="operatorName"
              label="Licensed operator"
              placeholder="e.g. D|R|P Holiday Homes"
              defaultValue={value("operatorName", base?.operator_name)}
            />
            <TextField
              name="operatorLicenceNumber"
              label="Operator licence number"
              defaultValue={value("operatorLicenceNumber", base?.operator_licence_number)}
            />
            <TextField
              name="nocReference"
              label="Building NOC reference"
              hint="The developer or owners association approval for holiday home use."
              defaultValue={value("nocReference", base?.noc_reference)}
            />
            <TextField name="nocExpiresOn" label="NOC expires on" type="date" defaultValue={permit?.noc_expires_on ?? ""} />
            <TextAreaField name="notes" label="Notes" rows={2} defaultValue={permit?.notes ?? ""} />
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            {permit ? (
              <Button type="button" variant="ghost" onClick={remove} disabled={removing}>
                <Trash2 className="size-4" />
                {removing ? "Removing…" : "Remove"}
              </Button>
            ) : (
              <span />
            )}
            <Submit busy={reading ? "Reading PDF…" : false} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
