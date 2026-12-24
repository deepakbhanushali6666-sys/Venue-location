import { supabase } from "@/integrations/supabase/client";

const API_BASE_URL =
  (import.meta.env["VITE_API_URL"] as string | undefined) ?? "http://localhost:4000/api";

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const auth = await authHeaders();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...auth,
      ...init?.headers,
    },
  });

  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error((body as { error?: string } | null)?.error ?? `Request failed (${res.status})`);
  }
  return body as T;
}

const get = <T>(path: string) => apiFetch<T>(path);
const post = <T>(path: string, body?: unknown) =>
  apiFetch<T>(
    path,
    body !== undefined ? { method: "POST", body: JSON.stringify(body) } : { method: "POST" },
  );
const patch = <T>(path: string, body?: unknown) =>
  apiFetch<T>(
    path,
    body !== undefined ? { method: "PATCH", body: JSON.stringify(body) } : { method: "PATCH" },
  );
const del = <T>(path: string) => apiFetch<T>(path, { method: "DELETE" });

export type VisitorSearch = {
  id: string;
  visitor_name: string;
  mobile: string;
  search_type: "venue" | "film" | "all" | "property";
  property_slug: string | null;
  requirements: Record<string, string>;
  created_at: string;
};
export const recordVisitorSearch = (payload: Omit<VisitorSearch, "created_at">) =>
  post<{ recorded: true }>("/visitors", payload);
export type VisitorFilters = {
  search?: string;
  type?: "" | VisitorSearch["search_type"];
  from?: string;
  to?: string;
  mobile?: string;
};
export type VisitorActivity = {
  mobile: string;
  visitor_name: string;
  names: string[];
  activity_count: number;
  search_count: number;
  property_views: number;
  unique_properties: number;
  first_activity: string;
  last_activity: string;
};
function visitorQuery(page: number, filters: VisitorFilters) {
  const query = new URLSearchParams({ page: String(page) });
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  return query.toString();
}
export const listVisitors = (page = 0, filters: VisitorFilters = {}) =>
  get<{ visitors: VisitorSearch[]; total: number }>(`/visitors?${visitorQuery(page, filters)}`);
export const listVisitorActivity = (page = 0, filters: VisitorFilters = {}) =>
  get<{ visitors: VisitorActivity[]; total: number; activityTotal: number }>(
    `/visitors/summary?${visitorQuery(page, filters)}`,
  );

// Venues
export const listVenues = (filters?: { category?: string; city?: string; search?: string }) => {
  const qs = new URLSearchParams(
    Object.entries(filters ?? {}).filter(([, v]) => Boolean(v)) as string[][],
  );
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return get<{ venues: Record<string, unknown>[] }>(`/venues${suffix}`);
};
export const listFeaturedVenues = () =>
  get<{ venues: Record<string, unknown>[] }>("/venues/featured");
export const getVenueBySlug = (slug: string) =>
  get<{ venue: Record<string, unknown> }>(`/venues/${slug}`);
export const listMyVenues = () => get<{ venues: Record<string, unknown>[] }>("/venues/mine");
export const createVenue = (payload: Record<string, unknown>) =>
  post<{ venue: Record<string, unknown> }>("/venues", payload);
export const createVenueDraft = (payload: Record<string, unknown>) =>
  post<{ draft: { id: string } }>("/venue-drafts", { payload });
export const updateVenue = (id: string, payload: Record<string, unknown>) =>
  patch<{ venue: Record<string, unknown> }>(`/venues/${id}`, payload);
export const setVenueStatus = (id: string, status: "approved" | "rejected" | "pending") =>
  patch<{ venue: Record<string, unknown> }>(`/venues/${id}/status`, { status });
export const setVenueFeatured = (id: string, featured: boolean) =>
  patch<{ venue: Record<string, unknown> }>(`/venues/${id}/featured`, { featured });
export const setVenuePricingVisibility = (id: string, show_pricing: boolean) =>
  patch<{ venue: { id: string; show_pricing: boolean } }>(
    `/venues/${id}/pricing-visibility`,
    { show_pricing },
  );
export const setVenueFeaturedOrder = (id: string, featured_order: number) =>
  patch<{ venue: Record<string, unknown> }>(`/venues/${id}/featured-order`, { featured_order });
export type VenueTransferOwner = {
  id: string;
  full_name: string;
  email: string;
  mobile: string;
};
export type VenueTransferPreview = {
  venue: {
    id: string;
    property_code: string;
    name: string;
    city: string;
    state: string;
    status: string;
    category: string;
    subcategory: string[];
    film_category: string;
    film_subcategory: string[];
    area: string;
    pincode: string;
    address: string;
    gst_number: string;
    description: string;
    amenities: string[];
    suitable_for: string[];
    booking_purposes: string[];
    booking_restrictions: string[];
    owner_id: string;
  };
  current_owner: VenueTransferOwner | null;
  new_owner: VenueTransferOwner;
  lead_count: number;
};
export const previewVenueTransfer = (
  id: string,
  property_code: string,
  account_identifier: string,
) =>
  post<{ preview: VenueTransferPreview }>(`/venues/${id}/transfer-preview`, {
    property_code,
    account_identifier,
  });
export const transferVenueOwner = (id: string, property_code: string, new_owner_id: string) =>
  post<{ transfer: { venue_id: string; previous_owner_id: string; new_owner_id: string } }>(
    `/venues/${id}/transfer-owner`,
    { property_code, new_owner_id },
  );
export const deleteVenue = (id: string) => del<void>(`/venues/${id}`);

// Leads
export const submitLead = (payload: Record<string, unknown>) =>
  post<{ leadCode: string }>("/leads", payload);
export const listLeads = () => get<{ leads: Record<string, unknown>[] }>("/leads");
export const updateLeadStatus = (id: string, status: string) =>
  patch<{ lead: Record<string, unknown> }>(`/leads/${id}`, { status });
export const deleteLead = (id: string) => del<void>(`/leads/${id}`);

// Subscriptions
export type AccountSubscription = {
  id: string;
  plan_name: string;
  status: string;
  amount: number;
  started_on: string | null;
  expires_on: string | null;
  invoice_number: string;
  photo_limit: number;
};

export const getMySubscription = () =>
  get<{ subscription: AccountSubscription | null }>("/subscriptions/mine");
export const listSubscriptions = () =>
  get<{ subscriptions: Record<string, unknown>[] }>("/subscriptions");
export type AdminSubscription = {
  id: string;
  owner_id: string;
  owner_name: string | null;
  owner_mobile: string | null;
  owner_email: string | null;
  property_count: number;
  invoice_number: string;
  plan_name: string;
  amount: number;
  status: string;
  started_on: string | null;
  expires_on: string | null;
  photo_limit: number;
  auto_lead_contact: boolean;
};
export type AdminSubscriptionPlanCode = "verified_listing" | "pro_marketing";
export type AdminSubscriptionAccountPreview = {
  account: {
    id: string;
    full_name: string;
    email: string;
    mobile: string;
    auto_lead_contact: boolean;
  };
  subscription: {
    id: string;
    plan_name: string;
    amount: number;
    status: string;
    started_on: string | null;
    expires_on: string | null;
    invoice_number: string;
  } | null;
  property_count: number;
};
export const listSubscriptionOwners = (page = 0) =>
  get<{ subscriptions: AdminSubscription[]; total: number; pageSize: number }>(
    `/subscriptions/owners?page=${page}`,
  );
export const previewAdminSubscriptionAccount = (email: string) =>
  get<AdminSubscriptionAccountPreview>(
    `/subscriptions/admin-preview?email=${encodeURIComponent(email)}`,
  );
export const assignAdminSubscription = (
  owner_id: string,
  plan_code: AdminSubscriptionPlanCode,
  auto_lead_contact: boolean,
) =>
  post<{ subscription: Record<string, unknown> }>("/subscriptions/admin-assign", {
    owner_id,
    plan_code,
    auto_lead_contact,
  });
export const revokeAdminSubscription = (ownerId: string) =>
  post<{ subscription: Record<string, unknown> }>(`/subscriptions/admin/${ownerId}/revoke`);
export type LeadContactAccessAccount = {
  id: string;
  full_name: string | null;
  email: string;
  mobile: string | null;
  auto_lead_contact: boolean;
};
export const listLeadContactAccess = () =>
  get<{ accounts: LeadContactAccessAccount[] }>("/admin/lead-contact-access");
export const setLeadContactAccess = (userId: string, enabled: boolean) =>
  patch<{ account: LeadContactAccessAccount }>(`/admin/lead-contact-access/${userId}`, {
    auto_lead_contact: enabled,
  });

// Payments
export const createPayment = (payload: Record<string, unknown>) =>
  post<{ payment: Record<string, unknown> }>("/payments", payload);
export const listMyPayments = () => get<{ payments: Record<string, unknown>[] }>("/payments/mine");
export const listPayments = () => get<{ payments: Record<string, unknown>[] }>("/payments");
export const getPayment = (id: string) =>
  get<{ payment: Record<string, unknown> }>(`/payments/${id}`);
export const verifyPayment = (id: string) => post<{ success: boolean }>(`/payments/${id}/verify`);
export const rejectPayment = (id: string, reason: string) =>
  post<{ success: boolean }>(`/payments/${id}/reject`, { reason });

// Reviews
export const getVenueReviews = (venueId: string) =>
  get<{ reviews: Record<string, unknown>[]; mine: Record<string, unknown> | null }>(
    `/reviews/venue/${venueId}`,
  );
export const listReviewsForModeration = () =>
  get<{ reviews: Record<string, unknown>[] }>("/reviews");
export const upsertReview = (payload: Record<string, unknown>) =>
  post<{ review: Record<string, unknown> }>("/reviews", payload);
export const moderateReview = (id: string, status: "approved" | "rejected", admin_note = "") =>
  patch<{ review: Record<string, unknown> }>(`/reviews/${id}/moderate`, { status, admin_note });
export const replyToReview = (id: string, owner_reply: string) =>
  patch<{ review: Record<string, unknown> }>(`/reviews/${id}/reply`, { owner_reply });

// Profiles
export const getProfile = (id: string) =>
  get<{ profile: Record<string, unknown> | null }>(`/profiles/${id}`);

// Admin
export const getAdminOverview = () =>
  get<{
    venues: Record<string, unknown>[];
    leads: Record<string, unknown>[];
    subscriptions: Record<string, unknown>[];
    payments: Record<string, unknown>[];
    audit: Record<string, unknown>[];
  }>("/admin/overview");
export const getAuditLog = () => get<{ audit: Record<string, unknown>[] }>("/admin/audit-log");
export const getExcelUploadAccess = () =>
  get<{ enabled: boolean; owner_admin_id: string | null }>("/admin/excel-upload-access");
export type ExcelUploadMember = {
  id: string;
  full_name: string;
  email: string;
  mobile: string | null;
};
export type ExcelUploadMembership = {
  uploader_id: string;
  active: boolean;
  created_at: string;
  updated_at: string;
  profile: ExcelUploadMember | null;
};
export type ExcelUploadMemberPreview = {
  member: ExcelUploadMember;
  can_grant: boolean;
  active: boolean;
  linked_elsewhere: boolean;
  is_admin: boolean;
  is_team: boolean;
};
export type ExcelUploadActivityStats = {
  total_uploads: number;
  by_member: Array<{
    uploader_id: string;
    full_name: string;
    email: string;
    uploads: number;
  }>;
  by_day: Array<{ date: string; uploads: number }>;
};
export type ExcelVenueImportActivity = {
  id: string;
  venue_id: string | null;
  uploader_id: string | null;
  uploader_name: string;
  uploader_email: string;
  property_code: string;
  venue_name: string;
  city: string;
  state: string;
  created_at: string;
  uploader: { id: string | null; full_name: string; email: string };
  venue: {
    id: string | null;
    property_code: string;
    name: string;
    city: string;
    state: string;
  } | null;
};
export const getExcelUploadMembers = () =>
  get<{ members: ExcelUploadMembership[] }>("/admin/excel-upload-team/members");
export const previewExcelUploadMember = (email: string) =>
  post<ExcelUploadMemberPreview>("/admin/excel-upload-team/preview", { email });
export const grantExcelUploadMember = (userId: string) =>
  post<{ member: ExcelUploadMember; active: boolean }>("/admin/excel-upload-team/members", {
    user_id: userId,
  });
export const setExcelUploadMemberActive = (userId: string, active: boolean) =>
  patch<{
    membership: Pick<ExcelUploadMembership, "uploader_id" | "active" | "created_at" | "updated_at">;
  }>(`/admin/excel-upload-team/members/${userId}`, { active });
export const getExcelUploadActivity = (page = 0) =>
  get<{
    stats: ExcelUploadActivityStats;
    imports: ExcelVenueImportActivity[];
    total: number;
    page: number;
    pageSize: number;
  }>(`/admin/excel-upload-team/activity?page=${page}`);
export type ExcelImportBatchStatus = "processing" | "pending_approval" | "incomplete" | "approved";
export type ExcelVerificationBatch = {
  id: string;
  owner_admin_id: string;
  uploader_id: string | null;
  uploader_name: string;
  uploader_email: string;
  total_rows: number;
  imported_rows: number;
  status: ExcelImportBatchStatus;
  created_at: string;
  finalized_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  uploader: { id: string | null; full_name: string; email: string };
  approved_by_profile: { full_name: string | null; email: string | null } | null;
  assignment: {
    verifier_id: string;
    active: boolean;
    assigned_at: string;
    profile: {
      id: string;
      full_name: string | null;
      email: string | null;
      mobile: string | null;
    } | null;
  } | null;
};
export type ExcelVerificationProperty = {
  venue_id: string;
  property_code: string;
  venue_name: string;
  city: string;
  state: string;
  status: string;
  category: string;
  subcategory: string[];
  film_category: string;
  film_subcategory: string[];
  area: string;
  pincode: string;
  address: string;
  gst_number: string;
  description: string;
  amenities: string[];
  suitable_for: string[];
  booking_purposes: string[];
  booking_restrictions: string[];
  contact_name: string | null;
  contact_mobile: string | null;
  contact_email: string | null;
  uploader_id: string | null;
  uploader_name: string;
  uploader_email: string;
};
export type ExcelVerificationContactEdit = {
  id: string;
  venue_id: string | null;
  property_code: string;
  venue_name: string;
  uploader_name: string;
  uploader_email: string;
  verifier_name: string;
  verifier_email: string;
  old_contact_name: string | null;
  old_contact_mobile: string | null;
  old_contact_email: string | null;
  new_contact_name: string | null;
  new_contact_mobile: string | null;
  new_contact_email: string | null;
  created_at: string;
};
export const getExcelVerificationAccess = () =>
  get<{ enabled: boolean; is_admin: boolean }>("/admin/verification-team/access");
export const getExcelVerificationBatches = () =>
  get<{ batches: ExcelVerificationBatch[]; is_admin: boolean }>("/admin/verification-team/batches");
export const finalizeExcelVerificationBatch = (batchId: string) =>
  post<{ batch: ExcelVerificationBatch }>(`/admin/verification-team/batches/${batchId}/finalize`);
export const approveExcelVerificationBatch = (batchId: string) =>
  post<{ batch: ExcelVerificationBatch }>(`/admin/verification-team/batches/${batchId}/approve`);
export const assignExcelBatchVerifier = (batchId: string, email: string) =>
  post<{ assignment: unknown; verifier: { full_name: string | null; email: string } }>(
    `/admin/verification-team/batches/${batchId}/assignment`,
    { email },
  );
export const revokeExcelBatchVerifier = (batchId: string) =>
  del<{ assignment: unknown }>(`/admin/verification-team/batches/${batchId}/assignment`);
export const getExcelVerificationBatchProperties = (batchId: string) =>
  get<{ properties: ExcelVerificationProperty[]; edits: ExcelVerificationContactEdit[] }>(
    `/admin/verification-team/batches/${batchId}/properties`,
  );
export const updateExcelVerificationContact = (
  batchId: string,
  venueId: string,
  contact: { contact_name: string; contact_mobile: string; contact_email: string },
) =>
  patch<{
    contact: {
      venue_id: string;
      contact_name: string | null;
      contact_mobile: string | null;
      contact_email: string | null;
    };
  }>(`/admin/verification-team/batches/${batchId}/properties/${venueId}/contact`, contact);
export type ExcelVerificationListingDetails = {
  name: string;
  category: string;
  subcategory: string[];
  film_category: string;
  film_subcategory: string[];
  city: string;
  state: string;
  area: string;
  pincode: string;
  address: string;
  gst_number: string;
  description: string;
  amenities: string[];
  suitable_for: string[];
  booking_purposes: string[];
  booking_restrictions: string[];
};
export const updateExcelVerificationListing = (
  batchId: string,
  venueId: string,
  listing: ExcelVerificationListingDetails,
) =>
  patch<{ listing: unknown }>(
    `/admin/verification-team/batches/${batchId}/properties/${venueId}/listing`,
    listing,
  );
export type AdminProperty = {
  id: string;
  property_code: string;
  name: string;
  city: string;
  state: string;
  category: string;
  suitable_for: string[] | null;
  status: string;
  owner_name: string | null;
  owner_mobile: string | null;
  owner_email: string | null;
};
export const getAdminProperties = () => get<{ properties: AdminProperty[] }>("/admin/properties");
export type AdminPropertyContact = {
  venue_id: string;
  contact_name: string | null;
  contact_mobile: string | null;
  contact_email: string | null;
};
export const updateAdminPropertyContact = (
  venueId: string,
  contact: Omit<AdminPropertyContact, "venue_id">,
) =>
  patch<{ contact: AdminPropertyContact }>(`/admin/properties/${venueId}/owner-contact`, contact);
export type AdminVenueImportRow = {
  owner_contact_name?: string;
  owner_contact_mobile?: string;
  owner_contact_email?: string;
  name?: string;
  city?: string;
  state?: string;
  area?: string;
  pincode?: string;
  suitable_for?: string[];
  category?: string;
  subcategory?: string[];
  film_category?: string;
  film_subcategory?: string[];
  address?: string;
  gst_number?: string;
  description?: string;
  amenities?: string[];
  booking_purposes?: string[];
  booking_restrictions?: string[];
};
export type AdminVenueImportResult = {
  row: number;
  success: boolean;
  venue_id?: string;
  property_code?: string;
  error?: string;
};
export const importAdminVenues = (rows: AdminVenueImportRow[]) =>
  post<{
    batch_id: string;
    batch_status: ExcelImportBatchStatus;
    imported: number;
    results: AdminVenueImportResult[];
  }>("/admin/properties/import", { rows });

// Property detail sheet + every enquiry filed against each property code
export type PropertyDetail = {
  id: string;
  property_code: string;
  name: string;
  category: string;
  subcategory: string[];
  city: string;
  state: string;
  area: string;
  address: string;
  capacity: number;
  starting_price: number;
  parking: string;
  description: string;
  amenities: string[] | null;
  suitable_for: string[] | null;
  booking_purposes: string[] | null;
  booking_restrictions: string[] | null;
  photos: string[] | null;
  status: string;
  created_at: string;
};
export type PropertyLead = {
  id: string;
  lead_code: string;
  property_code: string;
  venue_id: string | null;
  venue_name: string;
  customer_name: string;
  mobile: string;
  email: string;
  purpose: string;
  event_date: string | null;
  budget: string;
  guest_count: number | null;
  message: string;
  status: string;
  created_at: string;
};
export const getPropertyLeads = () =>
  get<{ properties: PropertyDetail[]; leads: PropertyLead[] }>("/admin/property-leads");

// Deletion requests (raised by owners/team members, actioned by admins)
export type DeletionRequest = {
  id: string;
  target_type: "venue" | "lead";
  venue_id: string | null;
  lead_id: string | null;
  property_code: string;
  target_label: string;
  target_details: string;
  requester_name: string;
  requester_mobile: string;
  requester_email: string;
  created_at: string;
};
export const listDeletionRequests = () =>
  get<{ requests: DeletionRequest[] }>("/deletion-requests");
export const createDeletionRequest = (target_type: "venue" | "lead", target_id: string) =>
  post<{ request: DeletionRequest }>("/deletion-requests", { target_type, target_id });
export const clearDeletionRequest = (id: string) => del<void>(`/deletion-requests/${id}`);

// Lead contact access (owners/team members unlock enquiry phone + email per property)
export type LeadContactRequestStatus = "pending" | "approved" | "rejected";
export type MyLeadContactRequest = {
  id: string;
  venue_id: string;
  status: LeadContactRequestStatus;
  created_at: string;
};
export type LeadContactRequest = MyLeadContactRequest & {
  requester_id: string;
  property_code: string;
  venue_name: string;
  requester_name: string;
  requester_email: string;
  requester_mobile: string;
  decided_at: string | null;
};
export const listLeadContactRequests = () =>
  get<{ requests: LeadContactRequest[] }>("/lead-contact-requests");
export const listMyLeadContactRequests = () =>
  get<{ requests: MyLeadContactRequest[] }>("/lead-contact-requests/mine");
export const requestLeadContactAccess = (venue_id: string) =>
  post<{ request: MyLeadContactRequest }>("/lead-contact-requests", { venue_id });
export const decideLeadContactRequest = (id: string, status: LeadContactRequestStatus) =>
  patch<{ request: LeadContactRequest }>(`/lead-contact-requests/${id}`, { status });
export const clearLeadContactRequest = (id: string) => del<void>(`/lead-contact-requests/${id}`);

// Team members (read-only staff access, managed by admins)
export type TeamMember = {
  id: string;
  full_name: string;
  email: string;
  mobile: string;
  auto_lead_contact: boolean;
};
export const listTeamMembers = () => get<{ members: TeamMember[] }>("/admin/team");
export const addTeamMember = (email: string) =>
  post<{ member: TeamMember }>("/admin/team", { email });
export const removeTeamMember = (userId: string) => del<void>(`/admin/team/${userId}`);
export const setTeamMemberAutoContact = (userId: string, auto_lead_contact: boolean) =>
  patch<{ member: TeamMember }>(`/admin/team/${userId}`, { auto_lead_contact });

// Venue categories & subcategories (admin-managed)
export type SubcategoryRecord = {
  id: string;
  category_id: string;
  name: string;
  slug: string;
  sort_order: number;
};
export type CategoryRecord = {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
  subcategories: SubcategoryRecord[];
};

export type CategoryKind = "venue" | "film";
export const listCategories = (kind: CategoryKind = "venue") =>
  get<{ categories: CategoryRecord[] }>(`/categories?kind=${kind}`);
export const createCategory = (payload: {
  name: string;
  sort_order?: number;
  kind?: CategoryKind;
}) => post<{ category: CategoryRecord }>("/categories", payload);
export const updateCategory = (id: string, payload: { name?: string; sort_order?: number }) =>
  patch<{ category: CategoryRecord }>(`/categories/${id}`, payload);
export const deleteCategory = (id: string) => del<void>(`/categories/${id}`);
export const createSubcategory = (
  categoryId: string,
  payload: { name: string; sort_order?: number },
) => post<{ subcategory: SubcategoryRecord }>(`/categories/${categoryId}/subcategories`, payload);
export const updateSubcategory = (id: string, payload: { name?: string; sort_order?: number }) =>
  patch<{ subcategory: SubcategoryRecord }>(`/categories/subcategories/${id}`, payload);
export const deleteSubcategory = (id: string) => del<void>(`/categories/subcategories/${id}`);

// Gallery (admin-managed photos & video links for the /gallery page)
export type GallerySection = "testimonial" | "celebrity";
export type GalleryItem = {
  id: string;
  section: GallerySection;
  media_type: "photo" | "video";
  url: string;
  sort_order: number;
};
export const listGalleryItems = () => get<{ items: GalleryItem[] }>("/gallery");
export const createGalleryItem = (payload: {
  section: GallerySection;
  media_type: "photo" | "video";
  url: string;
}) => post<{ item: GalleryItem }>("/gallery", payload);
export const deleteGalleryItem = (id: string) => del<void>(`/gallery/${id}`);

// Team members and advisors (admin-managed)
export type PeopleSection = "team" | "advisor";
export type PeopleProfile = {
  id: string;
  section: PeopleSection;
  name: string;
  title: string;
  description: string;
  photo_url: string;
  sort_order: number;
};
export const listPeopleProfiles = () => get<{ profiles: PeopleProfile[] }>("/people");
export const createPeopleProfile = (payload: Omit<PeopleProfile, "id">) =>
  post<{ profile: PeopleProfile }>("/people", payload);
export const updatePeopleProfile = (id: string, payload: Partial<Omit<PeopleProfile, "id">>) =>
  patch<{ profile: PeopleProfile }>(`/people/${id}`, payload);
export const deletePeopleProfile = (id: string) => del<void>(`/people/${id}`);

// Venue amenities (admin-managed options)
export type AmenityRecord = { id: string; name: string; sort_order: number };
export const listAmenities = () => get<{ amenities: AmenityRecord[] }>("/amenities");
export const createAmenity = (payload: { name: string; sort_order?: number }) =>
  post<{ amenity: AmenityRecord }>("/amenities", payload);
export const deleteAmenity = (id: string) => del<void>(`/amenities/${id}`);

// Venue state and city options (admin-managed)
export type LocationRecord = {
  id: string;
  kind: "state" | "city";
  name: string;
  sort_order: number;
  state_id: string | null;
};
export const listLocations = () => get<{ locations: LocationRecord[] }>("/locations");
export const createLocation = (payload: {
  kind: "state" | "city";
  name: string;
  sort_order?: number;
  state_id?: string;
}) => post<{ location: LocationRecord }>("/locations", payload);
export const assignCityState = (id: string, state_id: string) =>
  patch<{ location: LocationRecord }>(`/locations/${id}/state`, { state_id });
export const deleteLocation = (id: string) => del<void>(`/locations/${id}`);

// Lead purposes (admin-managed options)
export type PurposeRecord = { id: string; name: string; sort_order: number };
export const listPurposes = () => get<{ purposes: PurposeRecord[] }>("/purposes");
export const createPurpose = (payload: { name: string; sort_order?: number }) =>
  post<{ purpose: PurposeRecord }>("/purposes", payload);
export const updatePurpose = (id: string, payload: { name?: string; sort_order?: number }) =>
  patch<{ purpose: PurposeRecord }>(`/purposes/${id}`, payload);
export const deletePurpose = (id: string) => del<void>(`/purposes/${id}`);
