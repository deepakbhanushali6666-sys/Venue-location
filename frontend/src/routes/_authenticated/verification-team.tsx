import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  approveExcelVerificationBatch,
  assignExcelBatchVerifier,
  finalizeExcelVerificationBatch,
  getExcelVerificationBatchProperties,
  getExcelVerificationBatches,
  revokeExcelBatchVerifier,
  updateExcelVerificationContact,
  updateExcelVerificationListing,
  type ExcelVerificationBatch,
  type ExcelVerificationContactEdit,
  type ExcelVerificationListingDetails,
  type ExcelVerificationProperty,
} from "@/lib/api";
import { useRoles } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type ListingTextField = keyof Pick<
  ExcelVerificationListingDetails,
  | "name"
  | "category"
  | "film_category"
  | "city"
  | "state"
  | "area"
  | "pincode"
  | "address"
  | "gst_number"
  | "description"
>;
type ListingArrayField = keyof Pick<
  ExcelVerificationListingDetails,
  | "subcategory"
  | "film_subcategory"
  | "amenities"
  | "suitable_for"
  | "booking_purposes"
  | "booking_restrictions"
>;

const LISTING_TEXT_FIELDS: Array<{ key: ListingTextField; label: string; multiline?: boolean }> = [
  { key: "name", label: "Venue name" },
  { key: "category", label: "Category slug" },
  { key: "film_category", label: "Film category slug" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "area", label: "Area" },
  { key: "pincode", label: "PIN code" },
  { key: "address", label: "Address", multiline: true },
  { key: "gst_number", label: "GST number" },
  { key: "description", label: "Description", multiline: true },
];

const LISTING_ARRAY_FIELDS: Array<{ key: ListingArrayField; label: string }> = [
  { key: "suitable_for", label: "Listing purposes" },
  { key: "subcategory", label: "Venue subcategories" },
  { key: "film_subcategory", label: "Film subcategories" },
  { key: "amenities", label: "Amenities" },
  { key: "booking_purposes", label: "Booking purposes" },
  { key: "booking_restrictions", label: "Booking restrictions" },
];

function splitListInput(value: string) {
  return [
    ...new Set(
      value
        .split(/[,;\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export const Route = createFileRoute("/_authenticated/verification-team")({
  head: () => ({
    meta: [
      { title: "Verification Team | VENUES LOCATION" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: VerificationTeamPage,
});

function VerificationTeamPage() {
  const [userId, setUserId] = useState<string>();
  const { isAdmin, isExcelVerifier, loaded: rolesLoaded } = useRoles(userId);
  const [batches, setBatches] = useState<ExcelVerificationBatch[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [properties, setProperties] = useState<ExcelVerificationProperty[]>([]);
  const [edits, setEdits] = useState<ExcelVerificationContactEdit[]>([]);
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [editingProperty, setEditingProperty] = useState<ExcelVerificationProperty | null>(null);
  const [editingListing, setEditingListing] = useState<ExcelVerificationProperty | null>(null);
  const [listingDraft, setListingDraft] = useState<ExcelVerificationListingDetails | null>(null);
  const [contactName, setContactName] = useState("");
  const [contactMobile, setContactMobile] = useState("");
  const [contactEmail, setContactEmail] = useState("");

  const loadBatches = useCallback(async () => {
    setLoading(true);
    try {
      const response = await getExcelVerificationBatches();
      setBatches(response.batches);
      setError("");
      setSelectedBatchId((current) =>
        current && response.batches.some((batch) => batch.id === current)
          ? current
          : (response.batches[0]?.id ?? ""),
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load upload batches");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBatchDetails = useCallback(async (batchId: string) => {
    if (!batchId) {
      setProperties([]);
      setEdits([]);
      return;
    }
    setDetailLoading(true);
    try {
      const response = await getExcelVerificationBatchProperties(batchId);
      setProperties(response.properties);
      setEdits(response.edits);
      setPage(0);
    } catch (detailError) {
      setProperties([]);
      setEdits([]);
      setError(
        detailError instanceof Error ? detailError.message : "Could not load assigned properties",
      );
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id));
  }, []);

  useEffect(() => {
    if (rolesLoaded && (isAdmin || isExcelVerifier)) void loadBatches();
    else if (rolesLoaded) setLoading(false);
  }, [rolesLoaded, isAdmin, isExcelVerifier, loadBatches]);

  useEffect(() => {
    if (selectedBatchId) void loadBatchDetails(selectedBatchId);
  }, [selectedBatchId, loadBatchDetails]);

  const selectedBatch = batches.find((batch) => batch.id === selectedBatchId) ?? null;
  const canEditBatchListings = Boolean(
    isAdmin ||
    (isExcelVerifier &&
      selectedBatch &&
      ["pending_approval", "approved"].includes(selectedBatch.status)),
  );
  const filteredProperties = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return properties;
    return properties.filter((property) =>
      [
        property.property_code,
        property.venue_name,
        property.city,
        property.state,
        property.contact_name,
        property.contact_mobile,
        property.contact_email,
      ].some((value) => value?.toLowerCase().includes(term)),
    );
  }, [properties, search]);
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(filteredProperties.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleProperties = filteredProperties.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize,
  );
  const editCountsByUploader = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edit of edits) {
      const uploader = edit.uploader_name || edit.uploader_email || "Unknown uploader";
      counts.set(uploader, (counts.get(uploader) ?? 0) + 1);
    }
    return [...counts.entries()].sort((left, right) => right[1] - left[1]);
  }, [edits]);

  const assignVerifier = async (
    event: FormEvent<HTMLFormElement>,
    batch: ExcelVerificationBatch,
  ) => {
    event.preventDefault();
    const email = emails[batch.id]?.trim();
    if (!email || saving) return;
    setSaving(true);
    try {
      const { verifier } = await assignExcelBatchVerifier(batch.id, email);
      toast.success(
        `Verification access assigned to ${verifier.full_name || verifier.email} for ${batch.uploader_name || "this upload"}`,
      );
      setEmails((current) => ({ ...current, [batch.id]: "" }));
      await loadBatches();
    } catch (assignmentError) {
      toast.error(
        assignmentError instanceof Error ? assignmentError.message : "Could not assign verifier",
      );
    } finally {
      setSaving(false);
    }
  };

  const revokeVerifier = async (batch: ExcelVerificationBatch) => {
    if (saving || !window.confirm("Revoke this verifier's access to the entire upload batch?"))
      return;
    setSaving(true);
    try {
      await revokeExcelBatchVerifier(batch.id);
      toast.success("Verification access revoked");
      await loadBatches();
    } catch (revokeError) {
      toast.error(revokeError instanceof Error ? revokeError.message : "Could not revoke access");
    } finally {
      setSaving(false);
    }
  };

  const finalizeBatch = async (batch: ExcelVerificationBatch) => {
    if (saving) return;
    setSaving(true);
    try {
      const response = await finalizeExcelVerificationBatch(batch.id);
      toast.success(
        response.batch.status === "pending_approval"
          ? "Batch is complete and ready for approval"
          : "Batch checked; it is incomplete because some rows did not import",
      );
      await loadBatches();
    } catch (finalizeError) {
      toast.error(
        finalizeError instanceof Error ? finalizeError.message : "Could not finalize batch",
      );
    } finally {
      setSaving(false);
    }
  };

  const approveBatch = async (batch: ExcelVerificationBatch) => {
    if (
      saving ||
      !window.confirm(
        `Approve the unique properties from these ${batch.total_rows} uploaded rows by ${batch.uploader_name || batch.uploader_email}? Exact duplicates in this upload will be permanently deleted; existing listings will be kept.`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const response = await approveExcelVerificationBatch(batch.id);
      const approvedCount = response.batch.imported_rows;
      const duplicateCount = batch.imported_rows - approvedCount;
      toast.success(
        duplicateCount > 0
          ? `${approvedCount} unique properties approved; ${duplicateCount} duplicate ${
              duplicateCount === 1 ? "row" : "rows"
            } removed from this upload`
          : `${approvedCount} properties approved and made public`,
      );
      await loadBatches();
      if (selectedBatchId === batch.id) await loadBatchDetails(batch.id);
    } catch (approvalError) {
      toast.error(
        approvalError instanceof Error ? approvalError.message : "Could not approve batch",
      );
    } finally {
      setSaving(false);
    }
  };

  const openContactEditor = (property: ExcelVerificationProperty) => {
    setEditingProperty(property);
    setContactName(property.contact_name ?? "");
    setContactMobile(property.contact_mobile ?? "");
    setContactEmail(property.contact_email ?? "");
  };

  const saveContact = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingProperty || !selectedBatch || saving) return;
    setSaving(true);
    try {
      await updateExcelVerificationContact(selectedBatch.id, editingProperty.venue_id, {
        contact_name: contactName.trim(),
        contact_mobile: contactMobile.trim(),
        contact_email: contactEmail.trim(),
      });
      toast.success(
        `Contact details saved for ${editingProperty.property_code} from ${editingProperty.uploader_name || "the original upload"}`,
      );
      setEditingProperty(null);
      await loadBatchDetails(selectedBatch.id);
    } catch (saveError) {
      toast.error(
        saveError instanceof Error ? saveError.message : "Could not update property contact",
      );
    } finally {
      setSaving(false);
    }
  };

  const openListingEditor = (property: ExcelVerificationProperty) => {
    setEditingListing(property);
    setListingDraft({
      name: property.venue_name === "Details pending" ? "" : property.venue_name,
      category: property.category,
      subcategory: property.subcategory,
      film_category: property.film_category,
      film_subcategory: property.film_subcategory,
      city: property.city,
      state: property.state,
      area: property.area,
      pincode: property.pincode,
      address: property.address,
      gst_number: property.gst_number,
      description: property.description,
      amenities: property.amenities,
      suitable_for: property.suitable_for,
      booking_purposes: property.booking_purposes,
      booking_restrictions: property.booking_restrictions,
    });
  };

  const saveListing = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingListing || !listingDraft || !selectedBatch || saving) return;
    setSaving(true);
    try {
      await updateExcelVerificationListing(selectedBatch.id, editingListing.venue_id, listingDraft);
      toast.success(`Listing details saved for ${editingListing.property_code}`);
      setEditingListing(null);
      setListingDraft(null);
      await loadBatchDetails(selectedBatch.id);
    } catch (saveError) {
      toast.error(
        saveError instanceof Error ? saveError.message : "Could not update listing details",
      );
    } finally {
      setSaving(false);
    }
  };

  const setListingText = (field: ListingTextField, value: string) => {
    setListingDraft((current) => (current ? { ...current, [field]: value } : current));
  };
  const setListingArray = (field: ListingArrayField, value: string) => {
    setListingDraft((current) =>
      current ? { ...current, [field]: splitListInput(value) } : current,
    );
  };

  if (!rolesLoaded) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-16 text-center text-muted-foreground">
        Loading verification access…
      </main>
    );
  }
  if (!isAdmin && !isExcelVerifier) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-navy">Verification access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Ask an admin to assign you to an Excel upload batch.
        </p>
        <Link to="/dashboard" className="mt-4 inline-block font-bold text-navy underline">
          Return to dashboard
        </Link>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-sand px-4 py-10">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              to={isAdmin ? "/admin" : "/dashboard"}
              className="text-sm font-bold text-navy underline"
            >
              {isAdmin ? "Admin Panel" : "Dashboard"}
            </Link>
            <h1 className="mt-2 font-display text-3xl font-extrabold text-navy">
              Verification Team
            </h1>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              {isAdmin
                ? "Review complete workbook uploads, approve all properties together, and assign batches to contact verifiers."
                : "Only properties in batches assigned to you are shown here. Each contact change is recorded with its original uploader."}
            </p>
          </div>
          <Link
            to="/bulk-upload"
            className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy"
          >
            Excel Venue Upload
          </Link>
        </header>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-card p-4 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <section className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)]">
          <div className="rounded-xl border border-border bg-card p-5 shadow-panel">
            <h2 className="font-display text-xl font-bold text-navy">
              {isAdmin ? "Excel upload batches" : "Your assigned batches"}
            </h2>
            {loading ? (
              <p className="mt-4 text-sm text-muted-foreground">Loading batches…</p>
            ) : batches.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                {isAdmin ? "No Excel uploads yet." : "No upload batches are assigned to you."}
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                {batches.map((batch) => (
                  <article
                    key={batch.id}
                    className={`rounded-lg border p-4 ${
                      selectedBatchId === batch.id
                        ? "border-gold bg-gold/5"
                        : "border-border bg-background"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedBatchId(batch.id)}
                      className="w-full text-left"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-navy">
                          {batch.uploader_name || batch.uploader_email || "Excel uploader"}
                        </strong>
                        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-bold capitalize">
                          {batch.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {new Date(batch.created_at).toLocaleString()} ·{" "}
                        {batch.status === "approved"
                          ? `${batch.imported_rows} unique properties approved from ${batch.total_rows} uploaded rows`
                          : `${batch.imported_rows}/${batch.total_rows} properties imported`}
                      </p>
                    </button>

                    {isAdmin && (
                      <div className="mt-3 space-y-3 border-t border-border pt-3">
                        {batch.assignment?.active ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span>
                              Assigned to{" "}
                              <strong>
                                {batch.assignment.profile?.full_name ||
                                  batch.assignment.profile?.email ||
                                  "Verifier"}
                              </strong>
                            </span>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void revokeVerifier(batch)}
                              className="rounded-md border border-border px-3 py-1.5 text-xs font-bold text-destructive disabled:opacity-50"
                            >
                              Revoke access
                            </button>
                          </div>
                        ) : batch.status === "pending_approval" || batch.status === "approved" ? (
                          <form
                            onSubmit={(event) => void assignVerifier(event, batch)}
                            className="flex flex-col gap-2 sm:flex-row"
                          >
                            <input
                              type="email"
                              required
                              maxLength={254}
                              aria-label={`Verifier email for ${batch.uploader_name || "batch"}`}
                              placeholder="Verifier's registered email"
                              value={emails[batch.id] ?? ""}
                              onChange={(event) =>
                                setEmails((current) => ({
                                  ...current,
                                  [batch.id]: event.target.value,
                                }))
                              }
                              className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold"
                            />
                            <button
                              type="submit"
                              disabled={saving}
                              className="rounded-md border border-border px-3 py-2 text-xs font-bold text-navy disabled:opacity-50"
                            >
                              Assign verifier
                            </button>
                          </form>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Verification access is available after the batch is complete.
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {batch.status === "processing" &&
                            Date.now() - new Date(batch.created_at).getTime() >= 30 * 60 * 1000 && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void finalizeBatch(batch)}
                                className="rounded-md border border-border px-3 py-1.5 text-xs font-bold text-navy disabled:opacity-50"
                              >
                                Recover interrupted batch
                              </button>
                            )}
                          {batch.status === "pending_approval" && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void approveBatch(batch)}
                              className="rounded-md bg-gold px-3 py-1.5 text-xs font-extrabold text-gold-foreground disabled:opacity-50"
                            >
                              Approve unique properties ({batch.total_rows} uploaded)
                            </button>
                          )}
                          {batch.status === "incomplete" && (
                            <span className="text-xs text-destructive">
                              Not eligible for approve-all: some rows failed to import.
                            </span>
                          )}
                        </div>
                        {batch.status === "approved" && batch.approved_at && (
                          <p className="text-xs text-emerald-700">
                            Approved {new Date(batch.approved_at).toLocaleString()}
                            {batch.approved_by_profile?.full_name
                              ? ` by ${batch.approved_by_profile.full_name}`
                              : ""}
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-5 shadow-panel">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-navy">
                  {selectedBatch ? "Properties in this upload" : "Select an upload"}
                </h2>
                {selectedBatch && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Uploaded by{" "}
                    <strong>{selectedBatch.uploader_name || selectedBatch.uploader_email}</strong>
                    {selectedBatch.assignment?.profile &&
                      ` · verifier: ${selectedBatch.assignment.profile.full_name || selectedBatch.assignment.profile.email}`}
                  </p>
                )}
              </div>
              {selectedBatch && (
                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(0);
                  }}
                  placeholder="Search this upload"
                  aria-label="Search properties in selected upload"
                  className="w-full max-w-xs rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold"
                />
              )}
            </div>

            {selectedBatch && (
              <>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[54rem] text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="py-2">Property</th>
                        <th>Location</th>
                        <th>Original uploader</th>
                        <th>Contact details</th>
                        <th>Status</th>
                        <th className="text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailLoading ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-muted-foreground">
                            Loading properties…
                          </td>
                        </tr>
                      ) : visibleProperties.length ? (
                        visibleProperties.map((property) => (
                          <tr key={property.venue_id} className="border-t border-border">
                            <td className="py-3">
                              <strong className="text-navy">{property.property_code}</strong>
                              <div>{property.venue_name}</div>
                            </td>
                            <td>{[property.city, property.state].filter(Boolean).join(", ")}</td>
                            <td>
                              {property.uploader_name || property.uploader_email || "Unknown"}
                            </td>
                            <td className="max-w-52">
                              <div>{property.contact_name || "Name missing"}</div>
                              <div className="break-all text-xs text-muted-foreground">
                                {property.contact_mobile || "Phone missing"} ·{" "}
                                {property.contact_email || "Email missing"}
                              </div>
                            </td>
                            <td className="capitalize">{property.status}</td>
                            <td className="text-right">
                              <div className="flex flex-col items-end gap-1">
                                <button
                                  type="button"
                                  disabled={!canEditBatchListings}
                                  onClick={() => openListingEditor(property)}
                                  className="whitespace-nowrap font-bold text-navy underline disabled:opacity-50"
                                >
                                  Edit listing
                                </button>
                                <button
                                  type="button"
                                  disabled={!canEditBatchListings}
                                  onClick={() => openContactEditor(property)}
                                  className="whitespace-nowrap text-xs font-bold text-navy underline disabled:opacity-50"
                                >
                                  Edit contact
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-muted-foreground">
                            No properties found in this batch.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="mt-3 flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    {filteredProperties.length} properties · page {currentPage + 1} of {pageCount}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={currentPage === 0}
                      onClick={() => setPage(currentPage - 1)}
                      className="rounded-md border border-border px-3 py-1.5 font-bold disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={currentPage + 1 >= pageCount}
                      onClick={() => setPage(currentPage + 1)}
                      className="rounded-md border border-border px-3 py-1.5 font-bold disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>

        {selectedBatch && (
          <section className="rounded-xl border border-border bg-card p-5 shadow-panel">
            <h2 className="font-display text-xl font-bold text-navy">Contact edit tracking</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Each record shows the verifier, the original uploader, the property, and old/new
              contact details.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              {editCountsByUploader.map(([uploader, count]) => (
                <div
                  key={uploader}
                  className="rounded-lg border border-border bg-background px-4 py-3"
                >
                  <div className="text-xs text-muted-foreground">Edits to {uploader}'s upload</div>
                  <strong className="text-navy">{count} properties</strong>
                </div>
              ))}
              {!edits.length && (
                <p className="text-sm text-muted-foreground">
                  No contact edits have been made yet.
                </p>
              )}
            </div>
            {edits.length > 0 && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[56rem] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="py-2">Updated</th>
                      <th>Property</th>
                      <th>Original uploader</th>
                      <th>Verifier</th>
                      <th>Previous contact</th>
                      <th>New contact</th>
                    </tr>
                  </thead>
                  <tbody>
                    {edits.map((edit) => (
                      <tr key={edit.id} className="border-t border-border">
                        <td className="py-3">{new Date(edit.created_at).toLocaleString()}</td>
                        <td>
                          <strong className="text-navy">{edit.property_code}</strong>
                          <div>{edit.venue_name}</div>
                        </td>
                        <td>{edit.uploader_name || edit.uploader_email || "Unknown"}</td>
                        <td>{edit.verifier_name || edit.verifier_email || "Unknown"}</td>
                        <td>
                          {[edit.old_contact_name, edit.old_contact_mobile, edit.old_contact_email]
                            .filter(Boolean)
                            .join(" · ") || "Blank"}
                        </td>
                        <td>
                          {[edit.new_contact_name, edit.new_contact_mobile, edit.new_contact_email]
                            .filter(Boolean)
                            .join(" · ") || "Blank"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      {editingProperty && selectedBatch && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !saving) setEditingProperty(null);
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Edit property contact</DialogTitle>
              <DialogDescription>
                {editingProperty.property_code} · {editingProperty.venue_name}. This property came
                from {editingProperty.uploader_name || "the selected upload"}. Blank fields are
                allowed and can be completed later.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={(event) => void saveContact(event)} className="grid gap-4">
              <label className="grid gap-1 text-sm font-bold text-navy">
                Contact name
                <input
                  value={contactName}
                  onChange={(event) => setContactName(event.target.value)}
                  maxLength={200}
                  disabled={saving}
                  className="rounded-md border border-border bg-background px-3 py-2 font-normal"
                />
              </label>
              <label className="grid gap-1 text-sm font-bold text-navy">
                Contact phone
                <input
                  type="tel"
                  value={contactMobile}
                  onChange={(event) => setContactMobile(event.target.value)}
                  maxLength={40}
                  disabled={saving}
                  className="rounded-md border border-border bg-background px-3 py-2 font-normal"
                />
              </label>
              <label className="grid gap-1 text-sm font-bold text-navy">
                Contact email
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(event) => setContactEmail(event.target.value)}
                  maxLength={254}
                  disabled={saving}
                  className="rounded-md border border-border bg-background px-3 py-2 font-normal"
                />
              </label>
              <DialogFooter>
                <button
                  type="button"
                  onClick={() => setEditingProperty(null)}
                  disabled={saving}
                  className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-md bg-gold px-4 py-2 text-sm font-extrabold text-gold-foreground disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save contact"}
                </button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {editingListing && listingDraft && selectedBatch && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !saving) {
              setEditingListing(null);
              setListingDraft(null);
            }
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>Edit listing details</DialogTitle>
              <DialogDescription>
                {editingListing.property_code} · {editingListing.venue_name || "Details pending"}.
                Updates are saved to the listing immediately, including when it is public. Photos
                are managed separately. Use a category slug from the Reference Data sheet and
                comma-separated list values; empty fields are allowed.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={(event) => void saveListing(event)} className="grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {LISTING_TEXT_FIELDS.map(({ key, label, multiline }) => (
                  <label
                    key={key}
                    className={`grid gap-1 text-sm font-bold text-navy ${multiline ? "sm:col-span-2" : ""}`}
                  >
                    {label}
                    {multiline ? (
                      <textarea
                        rows={key === "description" ? 5 : 3}
                        value={listingDraft[key]}
                        onChange={(event) => setListingText(key, event.target.value)}
                        disabled={saving}
                        className="rounded-md border border-border bg-background px-3 py-2 font-normal"
                      />
                    ) : (
                      <input
                        value={listingDraft[key]}
                        onChange={(event) => setListingText(key, event.target.value)}
                        disabled={saving}
                        className="rounded-md border border-border bg-background px-3 py-2 font-normal"
                      />
                    )}
                  </label>
                ))}
                {LISTING_ARRAY_FIELDS.map(({ key, label }) => (
                  <label key={key} className="grid gap-1 text-sm font-bold text-navy">
                    {label}
                    <textarea
                      rows={2}
                      value={listingDraft[key].join(", ")}
                      onChange={(event) => setListingArray(key, event.target.value)}
                      disabled={saving}
                      className="rounded-md border border-border bg-background px-3 py-2 font-normal"
                    />
                  </label>
                ))}
              </div>
              <DialogFooter>
                <button
                  type="button"
                  onClick={() => {
                    setEditingListing(null);
                    setListingDraft(null);
                  }}
                  disabled={saving}
                  className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-md bg-gold px-4 py-2 text-sm font-extrabold text-gold-foreground disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save listing"}
                </button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </main>
  );
}
