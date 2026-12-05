"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, Pencil, Save, X } from "lucide-react";
import { AdminDashboardShell } from "@/components/admin-dashboard/admin-dashboard-shell";
import { BookingTravelDetailsDialog } from "@/components/booking-travel-details-dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { getAdminBookingVoucher, updateAdminBookingVoucher, type AdminBookingVoucher } from "@/lib/bookings";
import { fetchSiteLogoUrl } from "@/lib/site-logo";
import { createBookingVoucherPdf, loadVoucherLogoDataUrl, type BookingVoucherContent } from "../../../../frontend/lib/booking-voucher";

type VoucherDraft = { [K in keyof BookingVoucherContent]: string };
const fields = [
  ["inclusions", "Inclusions"], ["exclusions", "Exclusions"],
  ["termsAndConditions", "Terms and conditions"], ["specialInstructions", "Special instructions"],
  ["additionalRemarks", "Additional remarks"],
] as const;
const listFields = new Set<keyof BookingVoucherContent>(["inclusions", "exclusions", "termsAndConditions"]);
const toDraft = (content: BookingVoucherContent): VoucherDraft => ({ ...content,
  inclusions: content.inclusions.join("\n"), exclusions: content.exclusions.join("\n"),
  termsAndConditions: content.termsAndConditions.join("\n"),
});
const splitLines = (text: string) => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const toContent = (draft: VoucherDraft): BookingVoucherContent => ({ ...draft,
  inclusions: splitLines(draft.inclusions), exclusions: splitLines(draft.exclusions),
  termsAndConditions: splitLines(draft.termsAndConditions),
  specialInstructions: draft.specialInstructions.trim(), additionalRemarks: draft.additionalRemarks.trim(),
});

function VoucherPreview({ input, disabled }: { input: string; disabled: boolean }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const value = JSON.parse(input) as {
      source: AdminBookingVoucher["source"]; content: BookingVoucherContent;
      logoDataUrl: string; voucherNumber: string;
    };
    let active = true;
    let objectUrl = "";
    const timer = setTimeout(() => {
      void createBookingVoucherPdf(value.source, value).then(pdf => {
        objectUrl = URL.createObjectURL(pdf.output("blob"));
        if (active) setUrl(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      }).catch(error => { if (active) setError(error instanceof Error ? error.message : "Could not create voucher preview."); });
    }, 250);
    return () => { active = false; clearTimeout(timer); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [input]);
  function download() {
    if (!url || disabled) return;
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${(JSON.parse(input) as { voucherNumber: string }).voucherNumber}-Ancient-Trails-Booking-Voucher.pdf`;
    anchor.click();
  }
  return <div className="space-y-3">
    <div className="flex justify-end"><Button type="button" variant="outline" disabled={!url || disabled || Boolean(error)} onClick={download}><Download className="size-4" />Download PDF</Button></div>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : url
      ? <iframe title="Booking voucher preview" src={url} className="h-[80vh] min-h-[600px] w-full rounded-sm border border-border bg-white" />
      : <p role="status" className="text-sm">Preparing voucher preview…</p>}
  </div>;
}

function VoucherPageContent() {
  const search = useSearchParams();
  const bookingId = search.get("bookingId") || "";
  const toast = useToast();
  const [loadedData, setData] = useState<AdminBookingVoucher | null>(null);
  const [draft, setDraft] = useState<VoucherDraft | null>(null);
  const [editing, setEditing] = useState(search.get("mode") === "edit");
  const [saving, setSaving] = useState(false);
  const [loadedKey, setLoadedKey] = useState("");
  const [errorMessage, setError] = useState("");
  const [logo, setLogo] = useState("");
  const [travelKind, setTravelKind] = useState<"hotel" | "flight" | null>(null);
  const [reload, setReload] = useState(0);
  const requestKey = `${bookingId}:${reload}`;
  const data = loadedKey === requestKey ? loadedData : null;
  const loading = Boolean(bookingId) && loadedKey !== requestKey;
  const error = !bookingId ? "Select a booking to view its voucher." : loadedKey === requestKey ? errorMessage : "";
  const content = useMemo(() => draft ? toContent(draft) : null, [draft]);
  const dirty = Boolean(data && content && JSON.stringify(data.voucher.content) !== JSON.stringify(content));
  const validationError = content && [content.inclusions, content.exclusions, content.termsAndConditions]
    .some(items => items.length > 100 || items.some(item => item.length > 1000))
    ? "Use up to 100 entries per list, with no more than 1,000 characters per entry." : "";
  const previewInput = data && content && !validationError ? JSON.stringify({
    source: data.source, content: editing ? content : data.voucher.content,
    logoDataUrl: logo, voucherNumber: data.voucher.voucherNumber,
  }) : "";

  useEffect(() => {
    if (!bookingId) return;
    let active = true;
    void getAdminBookingVoucher(bookingId).then(response => {
      if (active) {
        setData(response.data); setDraft(toDraft(response.data.voucher.content));
        setError(""); setLoadedKey(requestKey);
      }
    }).catch(error => {
      if (active) {
        setData(null); setError(error instanceof Error ? error.message : "Could not load this booking voucher.");
        setLoadedKey(requestKey);
      }
    });
    return () => { active = false; };
  }, [bookingId, requestKey]);

  useEffect(() => {
    let active = true;
    void fetchSiteLogoUrl().then(loadVoucherLogoDataUrl).then(value => { if (active) setLogo(value); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    if (!data || !content || saving || validationError) return;
    setSaving(true);
    setError("");
    try {
      const response = await updateAdminBookingVoucher(bookingId, data.voucher.revision, content);
      setData(response.data);
      setDraft(toDraft(response.data.voucher.content));
      setEditing(false);
      toast.success("Voucher saved", "The saved content is available in the preview and traveller's download.");
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save voucher."); }
    finally { setSaving(false); }
  }

  return <AdminDashboardShell activeLabel="Bookings">
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <Link href="/bookings" onClick={event => { if (dirty && !window.confirm("Discard unsaved voucher changes?")) event.preventDefault(); }} className="inline-flex items-center gap-2 text-sm font-semibold text-primary"><ArrowLeft className="size-4" />Back to bookings</Link>
          <h1 className="text-2xl font-bold">Booking Voucher</h1>
          {data ? <p className="text-sm text-foreground/65">{data.voucher.voucherNumber}{data.voucher.revision > 0 ? ` · Revision ${data.voucher.revision}` : ""}</p> : null}
        </div>
        {data ? <div className="flex flex-wrap gap-2">
          {editing ? <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => { setDraft(toDraft(data.voucher.content)); setEditing(false); }}><X className="size-4" />Cancel</Button>
            <Button type="button" disabled={saving || Boolean(validationError)} onClick={() => void save()}><Save className="size-4" />{saving ? "Saving…" : "Save voucher"}</Button>
          </> : <Button type="button" variant="outline" onClick={() => setEditing(true)}><Pencil className="size-4" />Edit voucher</Button>}
        </div> : null}
      </div>

      {loading ? <p role="status" className="text-sm">Loading booking voucher…</p> : null}
      {error ? <div role="alert" className="rounded-sm border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}<button type="button" disabled={saving} onClick={() => { if (!dirty || window.confirm("Discard unsaved voucher changes and reload?")) setReload(value => value + 1); }} className="ml-3 underline">Reload voucher</button></div> : null}
      {data ? <>
        <section className="flex flex-wrap items-center gap-3 rounded-sm border border-border bg-white p-4 text-sm">
          <Button variant="outline" disabled={dirty || saving} render={<Link href={`/bookings/edit-booking?bookingId=${encodeURIComponent(bookingId)}`} />}><Pencil className="size-4" />Edit booking</Button>
          <Button type="button" variant="outline" disabled={dirty || saving} onClick={() => setTravelKind("hotel")}>Hotel details</Button>
          <Button type="button" variant="outline" disabled={dirty || saving} onClick={() => setTravelKind("flight")}>Flight / Train Details</Button>
          <span className="text-foreground/60">Amounts, travellers and payments use the booking editor.</span>
        </section>

        {editing && draft ? <section className="grid gap-4 rounded-sm border border-border bg-white p-5 sm:grid-cols-2">
          {fields.map(([key, label]) => <label key={key} className={`grid gap-2 text-sm font-semibold ${key === "termsAndConditions" ? "sm:col-span-2" : ""}`}>
            {label}{listFields.has(key) ? <span className="text-xs font-normal text-foreground/60">One entry per line</span> : null}
            <textarea value={draft[key]} disabled={saving} maxLength={listFields.has(key) ? 100000 : 5000} rows={key === "termsAndConditions" ? 5 : 4} onChange={event => setDraft(current => current ? { ...current, [key]: event.target.value } : current)} className="w-full rounded-md border border-border bg-white px-3 py-2 font-normal" />
          </label>)}
          <p className="text-sm text-foreground/65 sm:col-span-2">{dirty ? "Preview includes unsaved changes. Save the voucher before downloading." : "Voucher text is saved for this booking."}</p>
          {validationError ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{validationError}</p> : null}
        </section> : null}

        {previewInput ? <VoucherPreview key={previewInput} input={previewInput} disabled={dirty || saving} /> : null}

        {data.history.length ? <details className="rounded-sm border border-border bg-white p-5">
          <summary className="cursor-pointer text-sm font-semibold">Voucher history</summary>
          <p className="mt-2 text-xs text-foreground/60">Recent revisions. Using an earlier revision opens it for review before saving.</p>
          <div className="mt-3 space-y-2">{data.history.map(item => <div key={item.revision} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3 text-sm">
            <span>Revision {item.revision} · {new Date(item.changedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
            <Button type="button" variant="outline" disabled={saving || item.revision === data.voucher.revision} onClick={() => { setDraft(toDraft(item.content)); setEditing(true); }}>Use this revision</Button>
          </div>)}</div>
        </details> : null}
      </> : null}
      {data && travelKind ? <BookingTravelDetailsDialog booking={data.source.booking} kind={travelKind} onClose={() => setTravelKind(null)} onSaved={() => { setTravelKind(null); setReload(value => value + 1); }} /> : null}
    </div>
  </AdminDashboardShell>;
}

export default function BookingVoucherPage() {
  return <Suspense fallback={null}><VoucherPageContent /></Suspense>;
}
