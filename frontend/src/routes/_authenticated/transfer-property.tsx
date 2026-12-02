import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  getAdminProperties,
  previewVenueTransfer,
  transferVenueOwner,
  type AdminProperty,
  type VenueTransferPreview,
} from "@/lib/api";
import { useRoles } from "@/hooks/useAuth";

export const Route = createFileRoute("/_authenticated/transfer-property")({
  head: () => ({
    meta: [
      { title: "Transfer Property | VENUES LOCATION" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TransferPropertyPage,
});

function TransferPropertyPage() {
  const [userId, setUserId] = useState<string>();
  const [checked, setChecked] = useState(false);
  const { isAdmin } = useRoles(userId);
  const [properties, setProperties] = useState<AdminProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [propertyId, setPropertyId] = useState("");
  const [accountIdentifier, setAccountIdentifier] = useState("");
  const [preview, setPreview] = useState<VenueTransferPreview | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUserId(data.user?.id);
      setChecked(true);
    });
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    getAdminProperties()
      .then(({ properties: rows }) => {
        setProperties(rows);
        setLoadError("");
      })
      .catch((err: unknown) =>
        setLoadError(err instanceof Error ? err.message : "Could not load properties"),
      )
      .finally(() => setLoading(false));
  }, [isAdmin]);

  const selectedProperty = properties.find((property) => property.id === propertyId);

  const loadPreview = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedProperty || busy) return;

    setBusy(true);
    setPreview(null);
    try {
      const result = await previewVenueTransfer(
        selectedProperty.id,
        selectedProperty.property_code,
        accountIdentifier.trim(),
      );
      setPreview(result.preview);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not preview property transfer");
    } finally {
      setBusy(false);
    }
  };

  const confirmTransfer = async () => {
    if (!selectedProperty || !preview || busy) return;

    setBusy(true);
    try {
      await transferVenueOwner(
        selectedProperty.id,
        selectedProperty.property_code,
        preview.new_owner.id,
      );
      toast.success(
        `${selectedProperty.property_code} transferred to ${preview.new_owner.full_name || preview.new_owner.email}`,
      );
      setPreview(null);
      setAccountIdentifier("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not transfer property");
    } finally {
      setBusy(false);
    }
  };

  if (checked && !isAdmin) {
    return (
      <div className="grid min-h-[70vh] place-items-center bg-sand px-4 text-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-navy">Admin access required</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            This account does not have admin privileges.
          </p>
          <Link to="/dashboard" className="mt-4 inline-block font-bold text-gold">
            Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-sand px-4 py-10">
      <div className="mx-auto max-w-4xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-3xl font-extrabold text-navy">Transfer Property</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Transfer a property to an existing owner account.
            </p>
          </div>
          <Link
            to="/admin"
            className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy"
          >
            Back to Admin Panel
          </Link>
        </div>

        <section className="mt-6 rounded-xl border border-border bg-card p-6 shadow-panel">
          <h2 className="font-display text-xl font-extrabold text-navy">
            Choose property and new owner
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The recipient must already have an owner account. Transferring removes this property
            from the current owner’s dashboard and revokes their contact access.
          </p>

          {loadError ? (
            <p role="alert" className="mt-5 text-sm text-destructive">
              {loadError}
            </p>
          ) : (
            <form onSubmit={(event) => void loadPreview(event)} className="mt-5 grid gap-4">
              <div>
                <label htmlFor="transfer-property" className="text-sm font-bold text-navy">
                  Property
                </label>
                <select
                  id="transfer-property"
                  value={propertyId}
                  onChange={(event) => {
                    setPropertyId(event.target.value);
                    const property = properties.find((row) => row.id === event.target.value);
                    setAccountIdentifier(property?.owner_email || property?.owner_mobile || "");
                    setPreview(null);
                  }}
                  required
                  disabled={loading || busy}
                  className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold disabled:opacity-50"
                >
                  <option value="">{loading ? "Loading properties…" : "Select a property"}</option>
                  {properties.map((property) => (
                    <option key={property.id} value={property.id}>
                      {property.property_code} · {property.name} ·{" "}
                      {[property.city, property.state].filter(Boolean).join(", ")}
                    </option>
                  ))}
                </select>
                {selectedProperty && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Property contact: {selectedProperty.owner_name || "Not provided"}
                    {selectedProperty.owner_email ? ` · ${selectedProperty.owner_email}` : ""}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="transfer-owner-identifier" className="text-sm font-bold text-navy">
                  New owner’s registered email or mobile
                </label>
                <p className="mt-1 text-xs text-muted-foreground">
                  Property contact details are prefilled when available. The recipient must have an
                  account registered with this email or phone; updating a property contact does not
                  change account or login details.
                </p>
                <input
                  id="transfer-owner-identifier"
                  value={accountIdentifier}
                  onChange={(event) => {
                    setAccountIdentifier(event.target.value);
                    setPreview(null);
                  }}
                  autoComplete="off"
                  required
                  disabled={busy}
                  placeholder="Email address or mobile number"
                  className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold disabled:opacity-50"
                />
              </div>

              <button
                type="submit"
                disabled={busy || loading || !selectedProperty || !accountIdentifier.trim()}
                className="w-fit rounded-md border border-border px-4 py-2 text-sm font-bold text-navy disabled:opacity-50"
              >
                {busy && !preview ? "Checking account…" : "Preview transfer"}
              </button>
            </form>
          )}

          {preview && (
            <div className="mt-6 space-y-4 rounded-md border border-border bg-secondary/40 p-4 text-sm">
              <div>
                <h3 className="font-bold text-navy">Property</h3>
                <p>
                  {preview.venue.property_code} · {preview.venue.name}
                </p>
                <p className="text-muted-foreground">
                  {[preview.venue.city, preview.venue.state].filter(Boolean).join(", ")} ·{" "}
                  {preview.venue.status}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <h3 className="font-bold text-navy">Current owner</h3>
                  <p>{preview.current_owner?.full_name || "Unknown"}</p>
                  <p className="break-all text-muted-foreground">
                    {preview.current_owner?.email || "—"}
                  </p>
                </div>
                <div>
                  <h3 className="font-bold text-navy">New owner</h3>
                  <p>{preview.new_owner.full_name || "Owner"}</p>
                  <p className="break-all text-muted-foreground">{preview.new_owner.email}</p>
                  <p className="text-muted-foreground">{preview.new_owner.mobile || "—"}</p>
                </div>
              </div>
              <p>
                <strong>{preview.lead_count}</strong> enquiries will remain attached to this
                property and appear in the new owner’s dashboard.
              </p>
              <p className="text-xs text-muted-foreground">
                The previous owner loses property and lead dashboard access; their approved contact
                requests are revoked.
              </p>
              <button
                type="button"
                onClick={() => void confirmTransfer()}
                disabled={busy}
                className="rounded-md bg-gold px-4 py-2 text-sm font-extrabold text-gold-foreground disabled:opacity-50"
              >
                {busy ? "Transferring…" : "Confirm transfer"}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
