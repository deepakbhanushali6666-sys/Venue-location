import { useEffect, useMemo, useState } from "react";
import { StateCityFields } from "@/components/site/StateCityFields";
import { PropertyPagination, PROPERTIES_PER_PAGE } from "@/components/site/PropertyPagination";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Eye, Trash2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import {
  deleteLead,
  deleteVenue,
  getAdminOverview,
  getAuditLog,
  listDeletionRequests,
  rejectPayment as apiRejectPayment,
  previewVenueTransfer,
  setVenueFeatured,
  setVenueFeaturedOrder,
  setVenuePricingVisibility,
  setVenueStatus,
  transferVenueOwner,
  type VenueTransferPreview,
  updateVenue,
  verifyPayment as apiVerifyPayment,
} from "@/lib/api";
import { listCategories, type CategoryRecord } from "@/lib/api";
import { useRoles } from "@/hooks/useAuth";
import { downloadCsv } from "@/lib/csv";
import { formatBudget } from "@/lib/utils";
import { ReviewsPanel } from "@/components/site/ReviewsPanel";
import { CategoriesPanel } from "@/components/site/CategoriesPanel";
import { GalleryPanel } from "@/components/site/GalleryPanel";
import { Footer } from "@/components/site/Footer";
import { Header } from "@/components/site/Header";
import { PeoplePanel } from "@/components/site/PeoplePanel";
import { AmenitiesPanel } from "@/components/site/AmenitiesPanel";
import { LocationsPanel } from "@/components/site/LocationsPanel";
import { PurposesPanel } from "@/components/site/PurposesPanel";
import { TeamMembersPanel } from "@/components/site/TeamMembersPanel";
import { rowToVenue } from "@/lib/venue-mapping";
import { PublicVenueDetail } from "@/routes/venues.$slug";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [
      { title: "Admin Panel | VENUES LOCATION" },
      {
        name: "description",
        content: "VENUES LOCATION admin panel for venues, leads, owners and subscriptions.",
      },
      { property: "og:title", content: "Admin Panel | VENUES LOCATION" },
      { property: "og:description", content: "Manage venues, leads, owners and subscriptions." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminPanel,
});

type VenueRow = {
  id: string;
  property_code: string;
  slug: string;
  name: string;
  city: string;
  state: string;
  area: string;
  pincode: string;
  category: string;
  subcategory: string[];
  film_category: string;
  film_subcategory: string[];
  capacity: number;
  starting_price: number;
  show_pricing: boolean;
  parking: string;
  description: string;
  amenities: string[];
  suitable_for: string[];
  booking_purposes: string[];
  booking_restrictions: string[];
  photos: string[];
  video_url: string;
  map_query: string;
  status: string;
  featured: boolean;
  featured_order: number;
  created_at: string;
};

type LeadRow = {
  id: string;
  lead_code: string;
  property_code: string;
  customer_name: string;
  mobile: string;
  email: string;
  purpose: string;
  budget: string;
  status: string;
  venue_name: string;
  venue_id: string | null;
  message: string;
  created_at: string;
};

type Breakdown = { key: string; enquiries: number; booked: number; rate: number };

type SubRow = {
  id: string;
  owner_id: string;
  status: string;
  expires_on: string | null;
  invoice_number: string;
};

type PaymentRow = {
  id: string;
  owner_id: string;
  amount: number;
  method: string;
  reference: string;
  payer_name: string;
  note: string;
  status: string;
  admin_note: string;
  invoice_number: string;
  created_at: string;
};

type AuditRow = {
  id: string;
  action: string;
  entity_type: string;
  entity_label: string;
  from_value: string;
  to_value: string;
  created_at: string;
  actor_id: string | null;
};

const ACTION_LABELS: Record<string, string> = {
  venue_created: "Venue submitted",
  venue_status_changed: "Venue approval changed",
  venue_featured_changed: "Venue featured changed",
  venue_owner_contact_updated: "Property owner contact updated",
  venue_owner_transferred: "Venue owner transferred",
  lead_created: "Enquiry received",
  lead_status_changed: "Lead status changed",
  payment_verified: "Payment verified",
  payment_rejected: "Payment rejected",
  review_status_changed: "Review moderated",
};

function AdminPanel() {
  const [userId, setUserId] = useState<string>();
  const { isAdmin } = useRoles(userId);
  const [checked, setChecked] = useState(false);
  const [deletionRequestCount, setDeletionRequestCount] = useState(0);
  const [venues, setVenues] = useState<VenueRow[]>([]);
  const [venuePage, setVenuePage] = useState(0);
  const currentVenuePage = Math.min(
    venuePage,
    Math.max(0, Math.ceil(venues.length / PROPERTIES_PER_PAGE) - 1),
  );
  const visibleVenues = venues.slice(
    currentVenuePage * PROPERTIES_PER_PAGE,
    (currentVenuePage + 1) * PROPERTIES_PER_PAGE,
  );
  const changeVenuePage = (next: number) => {
    setVenuePage(next);
    document
      .getElementById("admin-venues-table")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [subs, setSubs] = useState<SubRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [auditFilter, setAuditFilter] = useState<string>("all");
  const [rangeDays, setRangeDays] = useState<number>(90);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [filmCategories, setFilmCategories] = useState<CategoryRecord[]>([]);
  const [editingVenue, setEditingVenue] = useState<string | null>(null);
  const [savingVenue, setSavingVenue] = useState<string | null>(null);
  const [reviewingVenueId, setReviewingVenueId] = useState<string | null>(null);
  const [savingReviewStatus, setSavingReviewStatus] = useState(false);
  const [deletingLead, setDeletingLead] = useState<string | null>(null);
  const [transferVenue, setTransferVenue] = useState<VenueRow | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUserId(data.user?.id);
      setChecked(true);
    });
  }, []);

  const loadAll = async () => {
    try {
      const {
        venues: v,
        leads: l,
        subscriptions: s,
        payments: p,
        audit: a,
      } = await getAdminOverview();
      setVenues(v as unknown as VenueRow[]);
      setLeads(l as unknown as LeadRow[]);
      setSubs(s as unknown as SubRow[]);
      setPayments(p as unknown as PaymentRow[]);
      setAudit(a as unknown as AuditRow[]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load admin data");
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    void loadAll();
    listCategories()
      .then(({ categories: rows }) => setCategories(rows))
      .catch(() => toast.error("Could not load venue categories"));
    listCategories("film")
      .then(({ categories: rows }) => setFilmCategories(rows))
      .catch(() => toast.error("Could not load film location categories"));
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    listDeletionRequests()
      .then(({ requests }) => setDeletionRequestCount(requests.length))
      .catch(() => setDeletionRequestCount(0));
  }, [isAdmin]);

  const verifyPayment = async (id: string) => {
    try {
      await apiVerifyPayment(id);
      toast.success("Payment verified. Account subscription activated.");
      void loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not verify payment");
    }
  };

  const rejectPayment = async (id: string) => {
    const reason = window.prompt("Reason for rejecting this payment?") ?? "";
    try {
      await apiRejectPayment(id, reason);
      toast.success("Payment rejected");
      void loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reject payment");
    }
  };

  const pipeline = useMemo(() => {
    const order = ["New", "Contacted", "Negotiation", "Site Visit", "Booked", "Closed"];
    return order.map((status) => ({
      status,
      count: leads.filter((l) => l.status === status).length,
    }));
  }, [leads]);

  const byPurpose = useMemo(() => {
    const map = new Map<string, number>();
    leads.forEach((l) => map.set(l.purpose || "Other", (map.get(l.purpose || "Other") ?? 0) + 1));
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [leads]);

  const activity30d = useMemo(() => {
    const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const recent = audit.filter((a) => new Date(a.created_at).getTime() >= since);
    return {
      approvals: recent.filter(
        (a) => a.action === "venue_status_changed" && a.to_value === "approved",
      ).length,
      rejections: recent.filter(
        (a) => a.action === "venue_status_changed" && a.to_value === "rejected",
      ).length,
      enquiries: recent.filter((a) => a.action === "lead_created").length,
      statusChanges: recent.filter((a) => a.action === "lead_status_changed").length,
    };
  }, [audit]);

  const venueById = useMemo(() => new Map(venues.map((v) => [v.id, v])), [venues]);

  const rangedLeads = useMemo(() => {
    if (rangeDays === 0) return leads;
    const since = Date.now() - rangeDays * 24 * 60 * 60 * 1000;
    return leads.filter((l) => new Date(l.created_at).getTime() >= since);
  }, [leads, rangeDays]);

  const buildBreakdown = (rows: LeadRow[], pick: (l: LeadRow) => string): Breakdown[] => {
    const map = new Map<string, { enquiries: number; booked: number }>();
    rows.forEach((l) => {
      const key = pick(l) || "Unassigned";
      const entry = map.get(key) ?? { enquiries: 0, booked: 0 };
      entry.enquiries += 1;
      if (l.status === "Booked") entry.booked += 1;
      map.set(key, entry);
    });
    return [...map.entries()]
      .map(([key, v]) => ({
        key,
        ...v,
        rate: v.enquiries ? Math.round((v.booked / v.enquiries) * 100) : 0,
      }))
      .sort((a, b) => b.enquiries - a.enquiries);
  };

  const byCategory = useMemo(
    () =>
      buildBreakdown(rangedLeads, (l) =>
        l.venue_id ? (venueById.get(l.venue_id)?.category ?? "") : "",
      ),
    [rangedLeads, venueById],
  );

  const byCity = useMemo(
    () =>
      buildBreakdown(rangedLeads, (l) =>
        l.venue_id ? (venueById.get(l.venue_id)?.city ?? "") : "",
      ),
    [rangedLeads, venueById],
  );

  const topVenues = useMemo(
    () => buildBreakdown(rangedLeads, (l) => l.venue_name).slice(0, 8),
    [rangedLeads],
  );

  const monthlyTrend = useMemo(() => {
    const months: { label: string; enquiries: number; booked: number }[] = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      const rows = leads.filter((l) => {
        const c = new Date(l.created_at);
        return `${c.getFullYear()}-${c.getMonth()}` === key;
      });
      months.push({
        label: d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" }),
        enquiries: rows.length,
        booked: rows.filter((l) => l.status === "Booked").length,
      });
    }
    return months;
  }, [leads]);

  const conversion = useMemo(() => {
    const booked = rangedLeads.filter((l) => l.status === "Booked").length;
    const open = rangedLeads.filter((l) => !["Booked", "Closed"].includes(l.status)).length;
    return {
      enquiries: rangedLeads.length,
      booked,
      open,
      rate: rangedLeads.length ? Math.round((booked / rangedLeads.length) * 100) : 0,
    };
  }, [rangedLeads]);

  const filteredAudit = useMemo(
    () => (auditFilter === "all" ? audit : audit.filter((a) => a.action === auditFilter)),
    [audit, auditFilter],
  );

  const refreshAudit = async () => {
    try {
      const { audit } = await getAuditLog();
      setAudit(audit as unknown as AuditRow[]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not refresh audit log");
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

  const setStatus = async (
    id: string,
    status: "approved" | "rejected" | "pending",
  ): Promise<boolean> => {
    try {
      await setVenueStatus(id, status);
      setVenues((prev) => prev.map((v) => (v.id === id ? { ...v, status } : v)));
      toast.success(`Venue ${status}`);
      void refreshAudit();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update venue status");
      return false;
    }
  };

  const toggleFeatured = async (id: string, featured: boolean) => {
    try {
      await setVenueFeatured(id, featured);
      setVenues((prev) => prev.map((v) => (v.id === id ? { ...v, featured } : v)));
      void refreshAudit();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update featured status");
    }
  };

  const togglePricingVisibility = async (venue: VenueRow) => {
    const show_pricing = !venue.show_pricing;
    try {
      await setVenuePricingVisibility(venue.id, show_pricing);
      setVenues((prev) =>
        prev.map((item) => (item.id === venue.id ? { ...item, show_pricing } : item)),
      );
      toast.success(show_pricing ? "Price shown publicly" : "Price hidden publicly");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update price visibility");
    }
  };

  const setFeaturedOrder = async (id: string, featured_order: number) => {
    if (!Number.isInteger(featured_order) || featured_order < 0) {
      toast.error("Featured order must be zero or a positive whole number");
      return;
    }
    const currentVenue = venues.find((venue) => venue.id === id);
    if (!currentVenue || currentVenue.featured_order === featured_order) return;
    try {
      await setVenueFeaturedOrder(id, featured_order);
      setVenues((prev) =>
        prev.map((venue) => (venue.id === id ? { ...venue, featured_order } : venue)),
      );
      toast.success(
        featured_order === 0
          ? "Featured order reset to newest first"
          : `Featured position set to ${featured_order}`,
      );
      void refreshAudit();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update featured order");
    }
  };

  const saveVenueDetails = async (venue: VenueRow, form: HTMLFormElement) => {
    const formData = new FormData(form);
    const data = Object.fromEntries(formData) as Record<string, string>;
    const updates = {
      city: data["city"]?.trim() ?? "",
      state: data["state"]?.trim() ?? "",
      area: data["area"]?.trim() ?? "",
      pincode: data["pincode"]?.trim() ?? "",
      category: data["category"]?.trim() ?? "",
      subcategory: formData
        .getAll("subcategory")
        .map((v) => String(v))
        .filter(Boolean),
    };
    if (!updates.city || !updates.state || !updates.category) {
      toast.error("City, state and category are required");
      return;
    }
    if (updates.pincode && !/^[1-9][0-9]{5}$/.test(updates.pincode)) {
      toast.error("Enter a valid 6-digit PIN Code");
      return;
    }
    setSavingVenue(venue.id);
    try {
      await updateVenue(venue.id, updates);
      setVenues((prev) =>
        prev.map((item) => (item.id === venue.id ? { ...item, ...updates } : item)),
      );
      setEditingVenue(null);
      toast.success("Venue details updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update venue details");
    } finally {
      setSavingVenue(null);
    }
  };

  const removeVenue = async (id: string, name: string) => {
    if (!window.confirm(`Delete venue "${name}"? This cannot be undone.`)) return;
    try {
      await deleteVenue(id);
      setVenues((prev) => prev.filter((v) => v.id !== id));
      toast.success("Venue deleted");
      void refreshAudit();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete venue");
    }
  };

  const removeLead = async (lead: LeadRow) => {
    if (
      !window.confirm(
        `Delete enquiry ${lead.lead_code} for ${lead.customer_name}? This cannot be undone.`,
      )
    )
      return;
    setDeletingLead(lead.id);
    try {
      await deleteLead(lead.id);
      setLeads((current) => current.filter((item) => item.id !== lead.id));
      toast.success("Enquiry deleted");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete enquiry");
    } finally {
      setDeletingLead(null);
    }
  };

  const stamp = new Date().toISOString().slice(0, 10);

  const exportAudit = () =>
    downloadCsv(
      `oms-audit-log-${stamp}.csv`,
      ["Date", "Action", "Entity Type", "Entity", "From", "To", "Actor ID"],
      filteredAudit.map((a) => [
        new Date(a.created_at).toLocaleString("en-IN"),
        ACTION_LABELS[a.action] ?? a.action,
        a.entity_type,
        a.entity_label,
        a.from_value,
        a.to_value,
        a.actor_id ?? "system/public",
      ]),
    );

  const exportLeads = () =>
    downloadCsv(
      `oms-leads-${stamp}.csv`,
      ["Lead ID", "Property Code", "Name", "Mobile", "Venue", "Purpose", "Budget", "Status"],
      leads.map((l) => [
        l.lead_code,
        l.property_code,
        l.customer_name,
        l.mobile,
        l.venue_name,
        l.purpose,
        formatBudget(l.budget),
        l.status,
      ]),
    );

  const exportVenues = () =>
    downloadCsv(
      `oms-venues-${stamp}.csv`,
      ["Property Code", "Venue", "City", "Category", "Status", "Featured", "Created"],
      venues.map((v) => [
        v.property_code,
        v.name,
        v.city,
        v.category,
        v.status,
        v.featured ? "Yes" : "No",
        new Date(v.created_at).toLocaleDateString("en-IN"),
      ]),
    );

  const rangeLabel = rangeDays === 0 ? "all time" : `last ${rangeDays} days`;

  const exportAnalytics = () =>
    downloadCsv(
      `oms-analytics-${stamp}.csv`,
      ["Metric", "Value"],
      [
        ...stats.map((s) => [s.label, s.value]),
        ["Approvals (30d)", activity30d.approvals],
        ["Rejections (30d)", activity30d.rejections],
        ["Enquiries (30d)", activity30d.enquiries],
        ["Lead status changes (30d)", activity30d.statusChanges],
        ...pipeline.map((p) => [`Leads · ${p.status}`, p.count]),
        ...byPurpose.map(([purpose, count]) => [`Purpose · ${purpose}`, count]),
        [`Conversion rate (${rangeLabel})`, `${conversion.rate}%`],
        [`Enquiries (${rangeLabel})`, conversion.enquiries],
        [`Booked (${rangeLabel})`, conversion.booked],
        [`Open leads (${rangeLabel})`, conversion.open],
        ...monthlyTrend.map((m) => [
          `Trend · ${m.label}`,
          `${m.enquiries} enquiries / ${m.booked} booked`,
        ]),
      ],
    );

  const exportBreakdown = (name: string, title: string, rows: Breakdown[]) =>
    downloadCsv(
      `oms-${name}-${stamp}.csv`,
      [title, "Enquiries", "Booked", "Conversion %"],
      rows.map((r) => [r.key, r.enquiries, r.booked, r.rate]),
    );

  const stats = [
    { label: "Total Venues", value: venues.length },
    { label: "Pending Approval", value: venues.filter((v) => v.status === "pending").length },
    { label: "Total Leads", value: leads.length },
    { label: "Bookings", value: leads.filter((l) => l.status === "Booked").length },
    { label: "Active Subscriptions", value: subs.filter((s) => s.status === "active").length },
  ];
  const reviewingVenue = venues.find((venue) => venue.id === reviewingVenueId);
  const reviewPurpose =
    reviewingVenue &&
    (reviewingVenue.category === "film-shooting-locations" ||
      Boolean(reviewingVenue.film_category) ||
      reviewingVenue.suitable_for.some((purpose) =>
        ["Film Shooting Locations", "Film Shoot"].includes(purpose),
      ))
      ? "film"
      : "venue";
  const decideReview = async (status: "approved" | "rejected") => {
    if (!reviewingVenue || savingReviewStatus) return;
    setSavingReviewStatus(true);
    try {
      if (await setStatus(reviewingVenue.id, status)) setReviewingVenueId(null);
    } finally {
      setSavingReviewStatus(false);
    }
  };

  return (
    <div className="min-h-screen bg-sand px-4 py-10">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-3xl font-extrabold text-navy">Admin Panel</h1>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/list-your-venue"
              className="rounded-md bg-gold px-4 py-2 text-sm font-bold text-gold-foreground"
            >
              Add Venue / Film Location
            </Link>
            <button
              onClick={exportVenues}
              className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy"
            >
              Export venues CSV
            </button>
            <button
              onClick={exportLeads}
              className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy"
            >
              Export leads CSV
            </button>
            <button
              onClick={exportAnalytics}
              className="rounded-md bg-gold px-4 py-2 text-sm font-bold text-navy"
            >
              Export analytics CSV
            </button>
            <Link
              to="/property-codes"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Property Codes
            </Link>
            <Link
              to="/transfer-property"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Transfer Property
            </Link>
            <Link
              to="/bulk-upload"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Excel Venue Upload
            </Link>
            <Link
              to="/excel-upload-team"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Excel Upload Team & Activity
            </Link>
            <Link
              to="/verification-team"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Verification Team
            </Link>
            <Link
              to="/visitors"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Visitors
            </Link>
            <Link
              to="/subscriptions"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Subscriptions
            </Link>
            <Link
              to="/lead-access"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Lead Access
            </Link>
            <Link
              to="/lead-page"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Lead Page
            </Link>
            <button
              type="button"
              onClick={() =>
                document
                  .getElementById("admin-team-members")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
            >
              Team Access
            </button>
            <Link
              to="/deletion-requests"
              className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-navy-foreground"
              aria-label={`Deletion Requests${deletionRequestCount ? `, ${deletionRequestCount} pending` : ""}`}
            >
              Deletion Requests
              {deletionRequestCount > 0 && (
                <span className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-gold px-1.5 py-0.5 text-xs font-extrabold text-navy">
                  {deletionRequestCount}
                </span>
              )}
            </Link>
            <Link
              to="/dashboard"
              className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy"
            >
              Owner Dashboard
            </Link>
          </div>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl border border-border bg-card p-5 shadow-panel">
              <div className="font-display text-3xl font-extrabold text-gold">{s.value}</div>
              <div className="text-xs uppercase tracking-wide text-muted-foreground">{s.label}</div>
            </div>
          ))}
        </div>

        <section className="mt-8 grid gap-4 lg:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="font-display text-lg font-extrabold text-navy">Last 30 days</h2>
            <dl className="mt-4 space-y-2 text-sm">
              {[
                ["Venue approvals", activity30d.approvals],
                ["Venue rejections", activity30d.rejections],
                ["New enquiries", activity30d.enquiries],
                ["Lead status changes", activity30d.statusChanges],
              ].map(([label, value]) => (
                <div
                  key={String(label)}
                  className="flex items-center justify-between border-b border-border pb-2 last:border-0"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-display font-extrabold text-navy">{value}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="font-display text-lg font-extrabold text-navy">Lead pipeline</h2>
            <div className="mt-4 space-y-2">
              {pipeline.map((p) => {
                const pct = leads.length ? Math.round((p.count / leads.length) * 100) : 0;
                return (
                  <div key={p.status}>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>{p.status}</span>
                      <span className="font-bold text-navy">{p.count}</span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-sand">
                      <div className="h-2 rounded-full bg-gold" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="font-display text-lg font-extrabold text-navy">Enquiries by purpose</h2>
            <ul className="mt-4 space-y-2 text-sm">
              {byPurpose.map(([purpose, count]) => (
                <li
                  key={purpose}
                  className="flex items-center justify-between border-b border-border pb-2 last:border-0"
                >
                  <span className="text-muted-foreground">{purpose}</span>
                  <span className="font-display font-extrabold text-navy">{count}</span>
                </li>
              ))}
              {byPurpose.length === 0 && (
                <li className="text-muted-foreground">No enquiries yet.</li>
              )}
            </ul>
          </div>
        </section>

        <section className="mt-8 rounded-xl border border-border bg-card p-6 shadow-panel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-extrabold text-navy">Advanced Analytics</h2>
            <select
              value={rangeDays}
              onChange={(e) => setRangeDays(Number(e.target.value))}
              className="rounded-md border border-border bg-background px-3 py-2 text-sm"
            >
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
              <option value={365}>Last 12 months</option>
              <option value={0}>All time</option>
            </select>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: `Enquiries (${rangeLabel})`, value: conversion.enquiries },
              { label: "Booked", value: conversion.booked },
              { label: "Open leads", value: conversion.open },
              { label: "Conversion rate", value: `${conversion.rate}%` },
            ].map((c) => (
              <div key={c.label} className="rounded-lg border border-border bg-sand/60 p-4">
                <div className="font-display text-2xl font-extrabold text-navy">{c.value}</div>
                <div className="text-xs uppercase tracking-wide text-muted-foreground">
                  {c.label}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6">
            <h3 className="font-display text-sm font-extrabold uppercase tracking-wide text-navy">
              Enquiry vs booking trend (6 months)
            </h3>
            <div className="mt-3 flex items-end gap-3">
              {monthlyTrend.map((m) => {
                const max = Math.max(1, ...monthlyTrend.map((x) => x.enquiries));
                return (
                  <div key={m.label} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex h-32 w-full items-end justify-center gap-1">
                      <div
                        className="w-3 rounded-t bg-navy"
                        style={{ height: `${(m.enquiries / max) * 100}%` }}
                        title={`${m.enquiries} enquiries`}
                      />
                      <div
                        className="w-3 rounded-t bg-gold"
                        style={{ height: `${(m.booked / max) * 100}%` }}
                        title={`${m.booked} booked`}
                      />
                    </div>
                    <span className="text-[11px] text-muted-foreground">{m.label}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <span className="h-2 w-3 rounded bg-navy" /> Enquiries
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-3 rounded bg-gold" /> Booked
              </span>
            </div>
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            {[
              { title: "Venue Category", rows: byCategory, file: "by-category" },
              { title: "City", rows: byCity, file: "by-city" },
            ].map((block) => (
              <div key={block.file}>
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-extrabold uppercase tracking-wide text-navy">
                    Enquiries by {block.title.toLowerCase()}
                  </h3>
                  <button
                    onClick={() => exportBreakdown(block.file, block.title, block.rows)}
                    className="text-xs font-bold text-gold"
                  >
                    Export CSV
                  </button>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="py-2">{block.title}</th>
                        <th>Enquiries</th>
                        <th>Booked</th>
                        <th>Conv. %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((r) => (
                        <tr key={r.key} className="border-t border-border">
                          <td className="py-2 font-bold capitalize text-navy">{r.key}</td>
                          <td>{r.enquiries}</td>
                          <td>{r.booked}</td>
                          <td>{r.rate}%</td>
                        </tr>
                      ))}
                      {block.rows.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-3 text-muted-foreground">
                            No data for this period.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-8">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-extrabold uppercase tracking-wide text-navy">
                Top venues by enquiries
              </h3>
              <button
                onClick={() => exportBreakdown("top-venues", "Venue", topVenues)}
                className="text-xs font-bold text-gold"
              >
                Export CSV
              </button>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-2">Venue</th>
                    <th>Enquiries</th>
                    <th>Booked</th>
                    <th>Conv. %</th>
                  </tr>
                </thead>
                <tbody>
                  {topVenues.map((r) => (
                    <tr key={r.key} className="border-t border-border">
                      <td className="py-2 font-bold text-navy">{r.key}</td>
                      <td>{r.enquiries}</td>
                      <td>{r.booked}</td>
                      <td>{r.rate}%</td>
                    </tr>
                  ))}
                  {topVenues.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-3 text-muted-foreground">
                        No data for this period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Subscription payments */}
        <section className="mt-8 rounded-xl border border-border bg-card p-6 shadow-panel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-extrabold text-navy">
                Subscription Payments
              </h2>
              <p className="text-sm text-muted-foreground">
                Verify a payment to activate or extend the owner's account-wide annual plan.
              </p>
            </div>
            <button
              onClick={() =>
                downloadCsv(
                  "oms-payments",
                  ["Date", "Owner", "Amount", "Method", "Reference", "Status"],
                  payments.map((p) => [
                    new Date(p.created_at).toLocaleDateString("en-IN"),
                    p.payer_name || p.owner_id,
                    p.amount,
                    p.method,
                    p.reference,
                    p.status,
                  ]),
                )
              }
              className="rounded-md border border-navy px-4 py-2 text-sm font-bold text-navy"
            >
              Export CSV
            </button>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-215 text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">Date</th>
                  <th>Payer</th>
                  <th>Amount</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-t border-border align-top">
                    <td className="py-3">{new Date(p.created_at).toLocaleDateString("en-IN")}</td>
                    <td>
                      <div className="font-bold text-navy">{p.payer_name || "—"}</div>
                      {p.note && <div className="text-xs text-muted-foreground">{p.note}</div>}
                    </td>
                    <td>₹{p.amount.toLocaleString("en-IN")}</td>
                    <td className="uppercase">{p.method}</td>
                    <td>{p.reference}</td>
                    <td className="font-bold capitalize text-navy">{p.status}</td>
                    <td>
                      {p.status === "pending" ? (
                        <div className="flex gap-2">
                          <button
                            onClick={() => verifyPayment(p.id)}
                            className="text-sm font-bold text-gold"
                          >
                            Verify
                          </button>
                          <button
                            onClick={() => rejectPayment(p.id)}
                            className="text-sm font-bold text-muted-foreground"
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">{p.admin_note || "—"}</span>
                      )}
                    </td>
                  </tr>
                ))}
                {payments.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-4 text-muted-foreground">
                      No subscription payments yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-8 rounded-xl border border-border bg-card p-6 shadow-panel">
          <h2 className="font-display text-xl font-extrabold text-navy">All Leads</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-190 text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">Lead ID</th>
                  <th>Property Code</th>
                  <th>Name</th>
                  <th>Mobile</th>
                  <th>Venue</th>
                  <th>Purpose</th>
                  <th>Details</th>
                  <th>Budget</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id} className="border-t border-border">
                    <td className="py-3 font-bold text-navy">{l.lead_code}</td>
                    <td className="font-semibold text-navy">{l.property_code || "—"}</td>
                    <td>{l.customer_name}</td>
                    <td>{l.mobile}</td>
                    <td>{l.venue_name || "—"}</td>
                    <td>{l.purpose}</td>
                    <td
                      className="max-w-70 whitespace-pre-line text-xs text-muted-foreground"
                      title={l.message || undefined}
                    >
                      {l.email ? `${l.email}\n` : ""}
                      {l.message || "—"}
                    </td>
                    <td>{formatBudget(l.budget) || "—"}</td>
                    <td>{l.status}</td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() => void removeLead(l)}
                        disabled={deletingLead === l.id}
                        aria-label={`Delete enquiry ${l.lead_code}`}
                        title={`Delete enquiry ${l.lead_code}`}
                        className="rounded-md p-1.5 text-destructive hover:bg-destructive/10 disabled:opacity-50"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </td>
                  </tr>
                ))}
                {leads.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-4 text-muted-foreground">
                      No leads yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section
          id="admin-venues-table"
          className="mt-8 scroll-mt-24 rounded-xl border border-border bg-card p-6 shadow-panel"
        >
          <h2 className="font-display text-xl font-extrabold text-navy">Venues</h2>
          <PropertyPagination
            page={currentVenuePage}
            total={venues.length}
            onPageChange={changeVenuePage}
          />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-260 table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[7%]" />
                <col className="w-[12%]" />
                <col className="w-[10%]" />
                <col className="w-[12%]" />
                <col className="w-[15%]" />
                <col className="w-[13%]" />
                <col className="w-[7%]" />
                <col className="w-[6%]" />
                <col className="w-[8%]" />
                <col className="w-[10%]" />
              </colgroup>
              <thead className="bg-secondary/60 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-2 py-3">Code</th>
                  <th className="px-2 py-3">Venue</th>
                  <th className="px-2 py-3">Location</th>
                  <th className="px-2 py-3">Category</th>
                  <th className="px-2 py-3">Booking types</th>
                  <th className="px-2 py-3">Restrictions</th>
                  <th className="px-2 py-3">Status</th>
                  <th className="px-2 py-3 text-center">Featured</th>
                  <th
                    className="px-2 py-3 text-center"
                    title="Lower numbers appear first; zero uses newest-first order"
                  >
                    Featured order
                  </th>
                  <th className="px-2 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleVenues.map((v) => (
                  <tr key={v.id} className="border-t border-border align-top hover:bg-secondary/30">
                    <td className="wrap-break-word px-2 py-4 font-bold text-navy">
                      {v.property_code}
                    </td>
                    <td className="wrap-break-word px-2 py-4 font-bold text-navy">{v.name}</td>
                    <td className="wrap-break-word px-2 py-4 text-sm">
                      {[v.area, v.city, v.state].filter(Boolean).join(", ")}
                      {v.pincode && (
                        <div className="text-xs text-muted-foreground">PIN {v.pincode}</div>
                      )}
                    </td>
                    <td className="px-2 py-4 text-sm">
                      <details>
                        <summary className="cursor-pointer font-semibold text-navy">
                          {v.category ? v.category : "No category"}
                          {v.subcategory?.length ? ` / ${v.subcategory.join(", ")}` : ""}
                        </summary>
                        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                          <li>
                            <span className="font-medium text-foreground">Venue use:</span>{" "}
                            {v.suitable_for?.length ? v.suitable_for.join(", ") : "Not set"}
                          </li>
                          <li>
                            <span className="font-medium text-foreground">Category:</span>{" "}
                            {v.category || "—"}
                          </li>
                          <li>
                            <span className="font-medium text-foreground">Subcategory:</span>{" "}
                            {v.subcategory?.length ? v.subcategory.join(", ") : "None"}
                          </li>
                          {(v.film_category || v.film_subcategory?.length) && (
                            <li>
                              <span className="font-medium text-foreground">Film location:</span>{" "}
                              {[v.film_category, ...(v.film_subcategory ?? [])]
                                .filter(Boolean)
                                .join(" / ")}
                            </li>
                          )}
                        </ul>
                      </details>
                    </td>
                    <td className="px-2 py-4 text-xs">
                      {v.booking_purposes?.length ? (
                        <details>
                          <summary className="cursor-pointer font-semibold text-navy">
                            {v.booking_purposes.length} booking types
                          </summary>
                          <ul className="mt-2 space-y-1 text-muted-foreground">
                            {v.booking_purposes.map((purpose) => (
                              <li key={purpose}>{purpose}</li>
                            ))}
                          </ul>
                        </details>
                      ) : (
                        <span className="text-muted-foreground">None listed</span>
                      )}
                    </td>
                    <td className="px-2 py-4 text-xs">
                      {v.booking_restrictions?.length ? (
                        <details>
                          <summary className="cursor-pointer font-semibold text-navy">
                            {v.booking_restrictions.length} restrictions
                          </summary>
                          <ul className="mt-2 space-y-1 text-muted-foreground">
                            {v.booking_restrictions.map((restriction) => (
                              <li key={restriction}>{restriction}</li>
                            ))}
                          </ul>
                        </details>
                      ) : (
                        <span className="text-muted-foreground">None listed</span>
                      )}
                    </td>
                    <td className="px-2 py-4">
                      <span
                        className={`inline-flex rounded-full px-2 py-1 text-xs font-bold capitalize ${
                          v.status === "approved"
                            ? "bg-emerald-50 text-emerald-700"
                            : v.status === "rejected"
                              ? "bg-red-50 text-red-700"
                              : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {v.status}
                      </span>
                    </td>
                    <td className="px-2 py-4 text-center">
                      <input
                        type="checkbox"
                        checked={v.featured}
                        aria-label={`Feature ${v.name}`}
                        onChange={(e) => toggleFeatured(v.id, e.target.checked)}
                      />
                    </td>
                    <td className="px-2 py-4">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        defaultValue={v.featured_order ?? 0}
                        disabled={!v.featured}
                        aria-label={`Featured order for ${v.name}`}
                        title="Lower numbers appear first; zero uses newest-first order"
                        onBlur={(event) =>
                          void setFeaturedOrder(v.id, Number(event.currentTarget.value))
                        }
                        className="w-16 rounded-md border border-border bg-background px-2 py-1 text-sm disabled:opacity-50"
                      />
                    </td>
                    <td className="px-2 py-4">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <button
                          onClick={() => setEditingVenue(editingVenue === v.id ? null : v.id)}
                          className="font-bold text-navy"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setTransferVenue(v)}
                          className="font-bold text-blue-700"
                        >
                          Transfer
                        </button>
                        {v.starting_price > 0 ? (
                          <button
                            type="button"
                            onClick={() => void togglePricingVisibility(v)}
                            aria-label={`${v.show_pricing ? "Hide" : "Show"} price for ${v.name}`}
                            className="font-bold text-navy"
                          >
                            {v.show_pricing ? "Hide price" : "Show price"}
                          </button>
                        ) : (
                          <span
                            className="text-muted-foreground"
                            title="Price is hidden at zero and will show automatically when a positive price is added, unless manually hidden."
                          >
                            No price
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => setReviewingVenueId(v.id)}
                          className="inline-flex items-center gap-1 font-bold text-gold"
                        >
                          <Eye className="size-3.5" />
                          Review listing
                        </button>

                        <button
                          onClick={() => void removeVenue(v.id, v.name)}
                          aria-label={`Delete ${v.name}`}
                          title={`Delete ${v.name}`}
                          className="inline-flex items-center text-destructive"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {visibleVenues.map(
                  (v) =>
                    editingVenue === v.id && (
                      <tr key={`${v.id}-editor`} className="border-t border-border bg-secondary/40">
                        <td colSpan={10} className="py-3">
                          <form
                            className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void saveVenueDetails(v, event.currentTarget);
                            }}
                          >
                            <StateCityFields
                              initialState={v.state}
                              initialCity={v.city}
                              className="rounded-md border border-border bg-background px-2 py-2 text-sm"
                            />
                            <input
                              name="area"
                              defaultValue={v.area}
                              placeholder="Area / Locality"
                              className="rounded-md border border-border bg-background px-2 py-2 text-sm"
                            />
                            <input
                              name="pincode"
                              defaultValue={v.pincode}
                              placeholder="PIN Code (optional)"
                              inputMode="numeric"
                              maxLength={6}
                              pattern="[1-9][0-9]{5}"
                              className="rounded-md border border-border bg-background px-2 py-2 text-sm"
                            />
                            <select
                              name="category"
                              defaultValue={v.category}
                              className="rounded-md border border-border bg-background px-2 py-2 text-sm"
                            >
                              {(v.suitable_for?.includes("Film Shooting Locations") &&
                              !v.suitable_for?.includes("Venue Bookings")
                                ? filmCategories
                                : categories
                              ).map((category) => (
                                <option key={category.id} value={category.slug}>
                                  {category.name}
                                </option>
                              ))}
                            </select>
                            <select
                              name="subcategory"
                              multiple
                              defaultValue={v.subcategory}
                              className="rounded-md border border-border bg-background px-2 py-2 text-sm"
                            >
                              {(
                                (v.suitable_for?.includes("Film Shooting Locations") &&
                                !v.suitable_for?.includes("Venue Bookings")
                                  ? filmCategories
                                  : categories
                                ).find((category) => category.slug === v.category)?.subcategories ??
                                []
                              ).map((subcategory) => (
                                <option key={subcategory.id}>{subcategory.name}</option>
                              ))}
                            </select>
                            <button
                              type="submit"
                              disabled={savingVenue === v.id}
                              className="rounded-md bg-gold px-3 py-2 text-sm font-bold text-gold-foreground disabled:opacity-60"
                            >
                              {savingVenue === v.id ? "Saving..." : "Save details"}
                            </button>
                          </form>
                        </td>
                      </tr>
                    ),
                )}
                {venues.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-4 text-muted-foreground">
                      No venues submitted yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <PropertyPagination
            page={currentVenuePage}
            total={venues.length}
            onPageChange={changeVenuePage}
          />
        </section>

        <nav
          className="sticky top-16 z-20 mt-6 flex flex-wrap gap-2 rounded-xl border border-border bg-background/95 p-3 shadow-card backdrop-blur"
          aria-label="Admin sections"
        >
          {(
            [
              ["admin-categories", "Categories"],
              ["admin-film-categories", "Film Categories"],
              ["admin-gallery", "Gallery"],
              ["admin-people", "Team & Advisors"],
              ["admin-amenities", "Amenities"],
              ["admin-locations", "Cities & States"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() =>
                document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
              className="rounded-md border border-border px-3 py-2 text-xs font-bold text-navy transition-colors hover:border-gold hover:bg-secondary"
            >
              {label}
            </button>
          ))}
        </nav>

        <ReviewsPanel
          mode="admin"
          venueNames={Object.fromEntries(venues.map((v) => [v.id, v.name]))}
        />

        <CategoriesPanel />

        <CategoriesPanel kind="film" />

        <GalleryPanel />

        <PeoplePanel />

        <AmenitiesPanel />

        <LocationsPanel />
        <PurposesPanel />

        <TeamMembersPanel />

        {transferVenue && (
          <VenueTransferDialog
            venue={transferVenue}
            onClose={() => setTransferVenue(null)}
            onTransferred={() => {
              setTransferVenue(null);
              void loadAll();
            }}
          />
        )}

        <section className="mt-8 rounded-xl border border-border bg-card p-6 shadow-panel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-extrabold text-navy">Audit Log</h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={auditFilter}
                onChange={(e) => setAuditFilter(e.target.value)}
                className="rounded-md border border-border bg-background px-3 py-2 text-sm"
              >
                <option value="all">All activity</option>
                {Object.entries(ACTION_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                onClick={exportAudit}
                className="rounded-md bg-navy px-4 py-2 text-sm font-bold text-sand"
              >
                Export audit CSV
              </button>
            </div>
          </div>
          <div className="mt-4 max-h-120 overflow-auto">
            <table className="w-full min-w-190 text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">When</th>
                  <th>Action</th>
                  <th>Record</th>
                  <th>From</th>
                  <th>To</th>
                </tr>
              </thead>
              <tbody>
                {filteredAudit.map((a) => (
                  <tr key={a.id} className="border-t border-border">
                    <td className="py-3 whitespace-nowrap">
                      {new Date(a.created_at).toLocaleString("en-IN")}
                    </td>
                    <td className="font-bold text-navy">{ACTION_LABELS[a.action] ?? a.action}</td>
                    <td>{a.entity_label || "—"}</td>
                    <td>{a.from_value || "—"}</td>
                    <td>{a.to_value || "—"}</td>
                  </tr>
                ))}
                {filteredAudit.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-muted-foreground">
                      No activity recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      {reviewingVenue && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="venue-review-title"
          className="fixed inset-0 z-[100] flex flex-col bg-sand"
        >
          <header className="z-10 flex flex-wrap items-center justify-between gap-3 bg-navy px-4 py-3 text-white shadow-lg sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setReviewingVenueId(null)}
                disabled={savingReviewStatus}
                className="shrink-0 rounded-md border border-white/30 px-3 py-2 text-sm font-bold hover:bg-white/10 disabled:opacity-50"
              >
                Back to admin
              </button>
              <div className="min-w-0">
                <h2 id="venue-review-title" className="font-display text-lg font-extrabold">
                  Listing review
                </h2>
                <p className="truncate text-xs text-white/75">
                  {reviewingVenue.property_code} · {reviewingVenue.name}
                </p>
              </div>
            </div>
            <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold capitalize">
              {reviewingVenue.status}
            </span>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="pointer-events-none" aria-hidden="true">
              <Header />
            </div>
            <div className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-center text-sm font-medium text-amber-900">
              {reviewingVenue.status === "approved"
                ? "Full public-listing preview. This listing is already visible to the public."
                : "Full public-listing preview. This listing is not visible to the public until approved."}
            </div>
            <PublicVenueDetail
              venue={rowToVenue(reviewingVenue)}
              purpose={reviewPurpose}
              previewMode
            />
            <div className="pointer-events-none" aria-hidden="true">
              <Footer />
            </div>
          </div>

          <footer className="z-10 flex flex-col gap-3 border-t border-border bg-card px-4 py-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p className="text-sm text-muted-foreground">
              Review the photos and listing details above before changing its status.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              {reviewingVenue.status !== "rejected" && (
                <button
                  type="button"
                  onClick={() => void decideReview("rejected")}
                  disabled={savingReviewStatus}
                  className="rounded-md border border-destructive px-4 py-2 text-sm font-bold text-destructive disabled:opacity-50"
                >
                  {savingReviewStatus ? "Saving…" : "Reject listing"}
                </button>
              )}
              {reviewingVenue.status !== "approved" && (
                <button
                  type="button"
                  onClick={() => void decideReview("approved")}
                  disabled={savingReviewStatus}
                  className="rounded-md bg-gold px-4 py-2 text-sm font-extrabold text-gold-foreground disabled:opacity-50"
                >
                  {savingReviewStatus ? "Saving…" : "Approve & publish"}
                </button>
              )}
            </div>
          </footer>
        </div>
      )}
    </div>
  );
}

function VenueTransferDialog({
  venue,
  onClose,
  onTransferred,
}: {
  venue: VenueRow;
  onClose: () => void;
  onTransferred: () => void;
}) {
  const [accountIdentifier, setAccountIdentifier] = useState("");
  const [preview, setPreview] = useState<VenueTransferPreview | null>(null);
  const [busy, setBusy] = useState(false);

  const loadPreview = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setPreview(null);
    try {
      const result = await previewVenueTransfer(
        venue.id,
        venue.property_code,
        accountIdentifier.trim(),
      );
      setPreview(result.preview);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not preview venue transfer");
    } finally {
      setBusy(false);
    }
  };

  const confirmTransfer = async () => {
    if (!preview || busy) return;
    setBusy(true);
    try {
      await transferVenueOwner(venue.id, venue.property_code, preview.new_owner.id);
      toast.success(
        `${venue.property_code} transferred to ${preview.new_owner.full_name || preview.new_owner.email}`,
      );
      onTransferred();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not transfer venue");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Transfer venue ownership</DialogTitle>
          <DialogDescription>
            The recipient must already have an owner account. Transferring removes this venue from
            the current owner’s dashboard and revokes their contact access.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(event) => void loadPreview(event)} className="grid gap-3">
          <div>
            <label htmlFor="transfer-property-code" className="text-xs font-bold text-navy">
              Property code
            </label>
            <input
              id="transfer-property-code"
              value={venue.property_code}
              readOnly
              className="mt-1 w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm text-navy"
            />
          </div>
          <div>
            <label htmlFor="transfer-owner-identifier" className="text-xs font-bold text-navy">
              New owner’s registered email or mobile
            </label>
            <input
              id="transfer-owner-identifier"
              value={accountIdentifier}
              onChange={(event) => {
                setAccountIdentifier(event.target.value);
                setPreview(null);
              }}
              autoComplete="off"
              required
              placeholder="Email address or mobile number"
              className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !accountIdentifier.trim()}
            className="w-fit rounded-md border border-border px-4 py-2 text-sm font-bold text-navy disabled:opacity-50"
          >
            {busy && !preview ? "Checking account…" : "Preview transfer"}
          </button>
        </form>

        {preview && (
          <div className="space-y-4 rounded-md border border-border bg-secondary/40 p-4 text-sm">
            <div>
              <h3 className="font-bold text-navy">Venue</h3>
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
              <strong>{preview.lead_count}</strong> enquiries will remain attached to this venue and
              appear in the new owner’s dashboard.
            </p>
            <p className="text-xs text-muted-foreground">
              The venue stays in the admin panel. The previous owner loses venue and lead dashboard
              access; their approved contact requests are revoked.
            </p>
          </div>
        )}

        <DialogFooter>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy disabled:opacity-50"
          >
            Cancel
          </button>
          {preview && (
            <button
              type="button"
              onClick={() => void confirmTransfer()}
              disabled={busy}
              className="rounded-md bg-gold px-4 py-2 text-sm font-extrabold text-gold-foreground disabled:opacity-50"
            >
              {busy ? "Transferring…" : "Confirm transfer"}
            </button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
