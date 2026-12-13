import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getAdminProperties, updateAdminPropertyContact, type AdminProperty } from "@/lib/api";
import { PropertyPagination, PROPERTIES_PER_PAGE } from "@/components/site/PropertyPagination";

export const Route = createFileRoute("/_authenticated/property-codes")({
  head: () => ({
    meta: [{ title: "Property Codes | VENUES LOCATION" }, { name: "robots", content: "noindex" }],
  }),
  component: PropertyCodesPage,
});

// Mirrors the visibility rules used by the public venues and film-location pages.
function listingPurposes(property: AdminProperty) {
  const purposes = property.suitable_for ?? [];
  const venue = purposes.length === 0 || purposes.includes("Venue Bookings");
  const film =
    purposes.includes("Film Shooting Locations") ||
    purposes.includes("Film Shoot") ||
    (purposes.length === 0 && property.category === "film-shooting-locations");
  return { venue, film };
}

function listingPurpose(property: AdminProperty) {
  const { venue, film } = listingPurposes(property);
  if (venue && film) return "Venue Booking & Film Shooting Location";
  if (film) return "Film Shooting Location";
  return venue ? "Venue Booking" : "Not set";
}

function PropertyCodesPage() {
  const [properties, setProperties] = useState<AdminProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [purposeFilter, setPurposeFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [editingProperty, setEditingProperty] = useState<AdminProperty | null>(null);
  const [savingContact, setSavingContact] = useState(false);
  const [contactName, setContactName] = useState("");
  const [contactMobile, setContactMobile] = useState("");
  const [contactEmail, setContactEmail] = useState("");

  useEffect(() => {
    getAdminProperties()
      .then(({ properties: rows }) => setProperties(rows))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Could not load properties"),
      )
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return properties.filter((p) => {
      const purposes = listingPurposes(p);
      const matchesPurpose =
        purposeFilter === "all" ||
        (purposeFilter === "venue" && purposes.venue) ||
        (purposeFilter === "film" && purposes.film);
      const matchesSearch =
        !term ||
        [p.property_code, p.name, p.city, p.owner_name, p.owner_mobile, p.owner_email].some(
          (value) => value?.toLowerCase().includes(term),
        );
      return matchesPurpose && matchesSearch;
    });
  }, [properties, query, purposeFilter]);
  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(filtered.length / PROPERTIES_PER_PAGE) - 1),
  );
  const visibleProperties = filtered.slice(
    currentPage * PROPERTIES_PER_PAGE,
    (currentPage + 1) * PROPERTIES_PER_PAGE,
  );
  const changePage = (next: number) => {
    setPage(next);
    document
      .getElementById("property-codes-table")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const openContactEditor = (property: AdminProperty) => {
    setEditingProperty(property);
    setContactName(property.owner_name ?? "");
    setContactMobile(property.owner_mobile ?? "");
    setContactEmail(property.owner_email ?? "");
  };

  const saveContact = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingProperty || savingContact) return;

    setSavingContact(true);
    try {
      const { contact } = await updateAdminPropertyContact(editingProperty.id, {
        contact_name: contactName.trim(),
        contact_mobile: contactMobile.trim(),
        contact_email: contactEmail.trim(),
      });
      setProperties((rows) =>
        rows.map((property) =>
          property.id === editingProperty.id
            ? {
                ...property,
                owner_name: contact.contact_name,
                owner_mobile: contact.contact_mobile,
                owner_email: contact.contact_email,
              }
            : property,
        ),
      );
      toast.success(`Contact details updated for ${editingProperty.property_code}`);
      setEditingProperty(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update property contact details");
    } finally {
      setSavingContact(false);
    }
  };

  return (
    <div className="min-h-screen bg-sand px-4 py-10">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-3xl font-extrabold text-navy">Property Codes</h1>
          <Link
            to="/admin"
            className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy"
          >
            Back to Admin Panel
          </Link>
        </div>

        <section
          id="property-codes-table"
          className="mt-6 scroll-mt-24 rounded-xl border border-border bg-card p-6 shadow-panel"
        >
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
              placeholder="Search by code, property, city or owner contact"
              aria-label="Search properties"
              className="w-full max-w-md rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold"
            />
            <select
              value={purposeFilter}
              onChange={(event) => {
                setPurposeFilter(event.target.value);
                setPage(0);
              }}
              aria-label="Filter properties by listing purpose"
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold sm:w-auto"
            >
              <option value="all">All properties</option>
              <option value="venue">Venues</option>
              <option value="film">Film Shooting Locations</option>
            </select>
          </div>
          {!error && !loading && (
            <PropertyPagination
              page={currentPage}
              total={filtered.length}
              onPageChange={changePage}
            />
          )}

          {error ? (
            <p className="mt-4 text-sm text-destructive">{error}</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-275 text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-2">Property Code</th>
                    <th>Property Name</th>
                    <th>Property Contact Name</th>
                    <th>Property Contact Phone</th>
                    <th>Property Contact Email</th>
                    <th>Location</th>
                    <th>Purpose of Use</th>
                    <th>Status</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {!loading &&
                    visibleProperties.map((p) => (
                      <tr key={p.id} className="border-t border-border">
                        <td className="py-3 font-bold text-navy">{p.property_code}</td>
                        <td>{p.name}</td>
                        <td>{p.owner_name || "Not provided"}</td>
                        <td className="whitespace-nowrap">{p.owner_mobile || "Not provided"}</td>
                        <td className="break-all">{p.owner_email || "Not provided"}</td>
                        <td>{[p.city, p.state].filter(Boolean).join(", ")}</td>
                        <td>{listingPurpose(p)}</td>
                        <td className="capitalize">{p.status}</td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => openContactEditor(p)}
                            className="whitespace-nowrap font-bold text-navy hover:text-gold"
                          >
                            Edit Contact
                          </button>
                        </td>
                      </tr>
                    ))}
                  {!loading && filtered.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-4 text-muted-foreground">
                        {properties.length === 0
                          ? "No properties yet."
                          : "No properties match your search and filter."}
                      </td>
                    </tr>
                  )}
                  {loading && (
                    <tr>
                      <td colSpan={9} className="py-4 text-muted-foreground">
                        Loading…
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {!error && !loading && (
            <PropertyPagination
              page={currentPage}
              total={filtered.length}
              onPageChange={changePage}
            />
          )}
        </section>
      </div>

      {editingProperty && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !savingContact) setEditingProperty(null);
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Edit property contact</DialogTitle>
              <DialogDescription>
                {editingProperty.property_code} · {editingProperty.name}. These details belong to
                this property only and will not change anyone’s account, login, or credentials.
                Leave a field blank if the detail is not available yet; you can add or update it
                later.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={(event) => void saveContact(event)} className="grid gap-4">
              <div>
                <label htmlFor="property-contact-name" className="text-sm font-bold text-navy">
                  Property contact name
                </label>
                <input
                  id="property-contact-name"
                  value={contactName}
                  onChange={(event) => setContactName(event.target.value)}
                  maxLength={200}
                  autoComplete="name"
                  disabled={savingContact}
                  className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold disabled:opacity-50"
                />
              </div>
              <div>
                <label htmlFor="property-contact-mobile" className="text-sm font-bold text-navy">
                  Property contact phone
                </label>
                <input
                  id="property-contact-mobile"
                  type="tel"
                  value={contactMobile}
                  onChange={(event) => setContactMobile(event.target.value)}
                  maxLength={40}
                  autoComplete="tel"
                  disabled={savingContact}
                  className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold disabled:opacity-50"
                />
              </div>
              <div>
                <label htmlFor="property-contact-email" className="text-sm font-bold text-navy">
                  Property contact email
                </label>
                <input
                  id="property-contact-email"
                  type="email"
                  value={contactEmail}
                  onChange={(event) => setContactEmail(event.target.value)}
                  maxLength={254}
                  autoComplete="email"
                  disabled={savingContact}
                  className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold disabled:opacity-50"
                />
              </div>
              <DialogFooter>
                <button
                  type="button"
                  onClick={() => setEditingProperty(null)}
                  disabled={savingContact}
                  className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingContact}
                  className="rounded-md bg-gold px-4 py-2 text-sm font-extrabold text-gold-foreground disabled:opacity-50"
                >
                  {savingContact ? "Saving…" : "Save contact"}
                </button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
