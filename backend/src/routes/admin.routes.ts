import { Router } from "express";
import { randomUUID } from "node:crypto";
import { withLeadContacts } from "../lib/leadContacts.js";
import {
  requireAdmin,
  requireAuth,
  requireExcelUploadAccess,
  type AuthedRequest,
} from "../middleware/auth.js";

export const adminRouter = Router();

const AUDIT_COLUMNS =
  "id, action, entity_type, entity_id, entity_label, from_value, to_value, created_at, actor_id";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_IMPORT_ROWS = 1000;
const IMPORT_CONCURRENCY = 10;
const IMPORT_PAGE_SIZE = 50;
const ADMIN_PROPERTY_PAGE_SIZE = 1000;
const ADMIN_PROPERTY_FILTER_BATCH_SIZE = 100;
const LISTING_PURPOSES = ["Venue Bookings", "Film Shooting Locations"];
type VenueImportRow = {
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

function isText(
  value: unknown,
  minLength: number,
  maxLength: number,
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length >= minLength &&
    value.trim().length <= maxLength
  );
}

function isOptionalText(value: unknown, minLength: number, maxLength: number) {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    isText(value, minLength, maxLength)
  );
}

function isTextArray(value: unknown, maxItems = 50): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= maxItems &&
    value.every(
      (item) =>
        typeof item === "string" &&
        item.trim().length > 0 &&
        item.length <= 120,
    )
  );
}

function isOptionalTextArray(value: unknown, maxItems = 50) {
  return value === undefined || value === null || isTextArray(value, maxItems);
}

function validateVenueImportRow(value: unknown): value is VenueImportRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    isOptionalText(row.owner_contact_name, 2, 80) &&
    isOptionalText(row.owner_contact_mobile, 8, 15) &&
    (row.owner_contact_mobile == null ||
      row.owner_contact_mobile === "" ||
      (typeof row.owner_contact_mobile === "string" &&
        /^[0-9+\s-]{8,15}$/.test(row.owner_contact_mobile.trim()))) &&
    isOptionalText(row.owner_contact_email, 3, 120) &&
    (row.owner_contact_email == null ||
      row.owner_contact_email === "" ||
      (typeof row.owner_contact_email === "string" &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.owner_contact_email.trim()))) &&
    isOptionalText(row.name, 0, 120) &&
    isOptionalText(row.city, 0, 120) &&
    isOptionalText(row.state, 0, 120) &&
    (row.area === undefined || isText(row.area, 0, 120)) &&
    (row.pincode === undefined ||
      row.pincode === "" ||
      (typeof row.pincode === "string" &&
        /^[1-9][0-9]{5}$/.test(row.pincode))) &&
    isOptionalTextArray(row.suitable_for, 2) &&
    (row.suitable_for ?? []).length <= 2 &&
    (row.suitable_for ?? []).every((purpose) =>
      LISTING_PURPOSES.includes(purpose),
    ) &&
    isOptionalText(row.category, 0, 120) &&
    isOptionalTextArray(row.subcategory) &&
    isOptionalText(row.film_category, 0, 120) &&
    isOptionalTextArray(row.film_subcategory) &&
    isOptionalText(row.address, 0, 240) &&
    (row.gst_number === undefined || isText(row.gst_number, 0, 20)) &&
    (row.description === undefined || isText(row.description, 0, 600)) &&
    isOptionalTextArray(row.amenities) &&
    isOptionalTextArray(row.booking_purposes) &&
    isOptionalTextArray(row.booking_restrictions)
  );
}

function slugify(value: string) {
  return (
    value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || "venue"
  );
}

function isEmail(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function parsePage(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isSafeInteger(parsed) && parsed >= 0
    ? Math.min(parsed, 100000)
    : 0;
}

adminRouter.get(
  "/excel-upload-access",
  requireAuth,
  async (req: AuthedRequest, res) => {
    res.json({
      enabled: Boolean(req.user?.isAdmin || req.user?.isExcelUploader),
      owner_admin_id: req.user?.isAdmin
        ? req.user.id
        : (req.user?.excelUploadOwnerAdminId ?? null),
    });
  },
);

adminRouter.get(
  "/excel-upload-team/members",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const { data: memberships, error } = await req
        .client!.from("excel_upload_memberships")
        .select("uploader_id, active, created_at, updated_at")
        .eq("owner_admin_id", req.user!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;

      const rows = memberships ?? [];
      if (!rows.length) {
        res.json({ members: [] });
        return;
      }

      const { data: profiles, error: profilesError } = await req
        .client!.from("profiles")
        .select("id, full_name, email, mobile")
        .in(
          "id",
          rows.map((row) => row.uploader_id),
        );
      if (profilesError) throw profilesError;
      const profileById = new Map(
        (profiles ?? []).map((profile) => [profile.id, profile]),
      );

      res.json({
        members: rows.map((membership) => ({
          ...membership,
          profile: profileById.get(membership.uploader_id) ?? null,
        })),
      });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  "/excel-upload-team/preview",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const email =
        typeof req.body?.email === "string"
          ? req.body.email.trim().toLowerCase()
          : "";
      if (!isEmail(email)) {
        res.status(400).json({ error: "Enter a valid account email address" });
        return;
      }

      const { data: profile, error: profileError } = await req
        .client!.from("profiles")
        .select("id, full_name, email, mobile")
        .ilike("email", email)
        .maybeSingle();
      if (profileError) throw profileError;
      if (!profile || profile.email.toLowerCase() !== email) {
        res.status(404).json({
          error:
            "No account found with that email. Ask the team member to sign up first.",
        });
        return;
      }

      const { data: privilegedRoles, error: roleError } = await req
        .client!.from("user_roles")
        .select("user_id, role")
        .eq("user_id", profile.id)
        .in("role", ["admin", "team"]);
      if (roleError) throw roleError;

      const { data: membership, error: membershipError } = await req
        .client!.from("excel_upload_memberships")
        .select("owner_admin_id, active")
        .eq("uploader_id", profile.id)
        .maybeSingle();
      if (membershipError) throw membershipError;

      const isAlreadyLinked = membership?.owner_admin_id === req.user!.id;
      const isAdmin = (privilegedRoles ?? []).some(
        (role) => role.role === "admin",
      );
      const isTeam = (privilegedRoles ?? []).some(
        (role) => role.role === "team",
      );
      res.json({
        member: profile,
        can_grant: !isAdmin && !isTeam && (!membership || isAlreadyLinked),
        active: isAlreadyLinked && membership.active,
        linked_elsewhere: Boolean(membership && !isAlreadyLinked),
        is_admin: isAdmin,
        is_team: isTeam,
      });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  "/excel-upload-team/members",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const userId =
        typeof req.body?.user_id === "string" ? req.body.user_id : "";
      if (!UUID_PATTERN.test(userId) || userId === req.user!.id) {
        res.status(400).json({ error: "Select a valid team member account" });
        return;
      }

      const { data: profile, error: profileError } = await req
        .client!.from("profiles")
        .select("id, full_name, email, mobile")
        .eq("id", userId)
        .maybeSingle();
      if (profileError) throw profileError;
      if (!profile) {
        res.status(404).json({ error: "Team member account was not found" });
        return;
      }

      const { data: privilegedRoles, error: roleError } = await req
        .client!.from("user_roles")
        .select("user_id, role")
        .eq("user_id", userId)
        .in("role", ["admin", "team"]);
      if (roleError) throw roleError;
      if (privilegedRoles?.some((role) => role.role === "admin")) {
        res.status(400).json({
          error: "Admin accounts cannot be added as Excel upload members",
        });
        return;
      }
      if (privilegedRoles?.some((role) => role.role === "team")) {
        res.status(400).json({
          error:
            "Remove the account's existing Team role before granting upload-only access",
        });
        return;
      }

      const { data: existing, error: existingError } = await req
        .client!.from("excel_upload_memberships")
        .select("owner_admin_id, active")
        .eq("uploader_id", userId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing && existing.owner_admin_id !== req.user!.id) {
        res.status(409).json({
          error:
            "This account is already assigned to another admin. Revoke that access first.",
        });
        return;
      }

      const { error } = await req
        .client!.from("excel_upload_memberships")
        .upsert(
          {
            uploader_id: userId,
            owner_admin_id: req.user!.id,
            added_by: req.user!.id,
            active: true,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "uploader_id" },
        );
      if (error) throw error;

      res.status(201).json({ member: profile, active: true });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.patch(
  "/excel-upload-team/members/:userId",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const active = req.body?.active;
      if (
        !UUID_PATTERN.test(req.params.userId) ||
        typeof active !== "boolean"
      ) {
        res
          .status(400)
          .json({ error: "A valid user ID and active flag are required" });
        return;
      }

      const { data, error } = await req
        .client!.from("excel_upload_memberships")
        .update({ active, updated_at: new Date().toISOString() })
        .eq("uploader_id", req.params.userId)
        .eq("owner_admin_id", req.user!.id)
        .select("uploader_id, active, created_at, updated_at")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        res
          .status(404)
          .json({ error: "Excel upload team member was not found" });
        return;
      }
      res.json({ membership: data });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get(
  "/excel-upload-team/activity",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const page = parsePage(req.query["page"]);
      const from = page * IMPORT_PAGE_SIZE;
      const to = from + IMPORT_PAGE_SIZE - 1;
      const [statsResult, importsResult] = await Promise.all([
        req.client!.rpc("get_excel_upload_activity", { p_days: 30 }),
        req
          .client!.from("excel_venue_imports")
          .select(
            "id, venue_id, uploader_id, uploader_name, uploader_email, property_code, venue_name, city, state, created_at",
            { count: "exact" },
          )
          .eq("owner_admin_id", req.user!.id)
          .order("created_at", { ascending: false })
          .range(from, to),
      ]);
      if (statsResult.error) throw statsResult.error;
      if (importsResult.error) throw importsResult.error;

      const imports = importsResult.data ?? [];
      res.json({
        stats: statsResult.data,
        imports: imports.map((item) => ({
          ...item,
          uploader: {
            id: item.uploader_id,
            full_name: item.uploader_name,
            email: item.uploader_email,
          },
          venue: {
            id: item.venue_id,
            property_code: item.property_code,
            name: item.venue_name,
            city: item.city,
            state: item.state,
          },
        })),
        total: importsResult.count ?? 0,
        page,
        pageSize: IMPORT_PAGE_SIZE,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: combined dashboard data (venues, leads, subscriptions, payments, audit log) in one call.
adminRouter.get(
  "/overview",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const client = req.client!;
      const [venues, leads, subscriptions, payments, audit] = await Promise.all(
        [
          client
            .from("venues")
            .select(
              "id, property_code, slug, name, city, state, area, pincode, category, subcategory, film_category, film_subcategory, capacity, starting_price, show_pricing, parking, description, amenities, suitable_for, booking_purposes, booking_restrictions, photos, video_url, map_query, status, featured, featured_order, created_at",
            )
            .order("created_at", { ascending: false }),
          client
            .from("leads")
            .select(
              "id, lead_code, property_code, customer_name, purpose, budget, status, venue_name, venue_id, message, created_at",
            )
            .order("created_at", { ascending: false }),
          client
            .from("subscriptions")
            .select("id, owner_id, status, expires_on, invoice_number"),
          client
            .from("payments")
            .select("*")
            .order("created_at", { ascending: false }),
          client
            .from("audit_log")
            .select(AUDIT_COLUMNS)
            .order("created_at", { ascending: false })
            .limit(500),
        ],
      );

      if (venues.error) throw venues.error;
      if (leads.error) throw leads.error;
      if (subscriptions.error) throw subscriptions.error;
      if (payments.error) throw payments.error;
      if (audit.error) throw audit.error;

      res.json({
        venues: venues.data,
        leads: await withLeadContacts(client, leads.data),
        subscriptions: subscriptions.data,
        payments: payments.data,
        audit: audit.data,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: property code directory.
adminRouter.get(
  "/properties",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const properties = [];
      for (let offset = 0; ; offset += ADMIN_PROPERTY_PAGE_SIZE) {
        const { data, error } = await req
          .client!.from("venues")
          .select(
            "id, owner_id, property_code, name, city, state, category, suitable_for, status",
          )
          .order("created_at")
          .order("id")
          .range(offset, offset + ADMIN_PROPERTY_PAGE_SIZE - 1);
        if (error) throw error;
        const page = data ?? [];
        properties.push(...page);
        if (page.length < ADMIN_PROPERTY_PAGE_SIZE) break;
      }

      properties.sort((left, right) => {
        const leftSequence = Number(/^VL-(\d+)$/i.exec(left.property_code)?.[1]);
        const rightSequence = Number(
          /^VL-(\d+)$/i.exec(right.property_code)?.[1],
        );
        const leftHasSequence = Number.isSafeInteger(leftSequence);
        const rightHasSequence = Number.isSafeInteger(rightSequence);

        if (leftHasSequence && rightHasSequence) {
          if (leftSequence !== rightSequence) return leftSequence - rightSequence;
        } else if (leftHasSequence) {
          return -1;
        } else if (rightHasSequence) {
          return 1;
        }

        return (
          left.property_code.localeCompare(right.property_code) ||
          left.id.localeCompare(right.id)
        );
      });

      const ownerIds = [
        ...new Set(properties.map((property) => property.owner_id)),
      ];
      if (ownerIds.length === 0) {
        res.json({ properties: [] });
        return;
      }

      const profileQueries = [];
      for (
        let offset = 0;
        offset < ownerIds.length;
        offset += ADMIN_PROPERTY_FILTER_BATCH_SIZE
      ) {
        profileQueries.push(
          req
            .client!.from("profiles")
            .select("id, full_name, mobile, email")
            .in(
              "id",
              ownerIds.slice(
                offset,
                offset + ADMIN_PROPERTY_FILTER_BATCH_SIZE,
              ),
            ),
        );
      }

      const propertyIds = properties.map((property) => property.id);
      const contactQueries = [];
      for (
        let offset = 0;
        offset < propertyIds.length;
        offset += ADMIN_PROPERTY_FILTER_BATCH_SIZE
      ) {
        contactQueries.push(
          req
            .client!.from("venue_owner_contacts")
            .select("venue_id, contact_name, contact_mobile, contact_email")
            .in(
              "venue_id",
              propertyIds.slice(
                offset,
                offset + ADMIN_PROPERTY_FILTER_BATCH_SIZE,
              ),
            ),
        );
      }

      const [profileResults, contactResults] = await Promise.all([
        Promise.all(profileQueries),
        Promise.all(contactQueries),
      ]);
      const profilesError = profileResults.find((result) => result.error)?.error;
      const contactsError = contactResults.find((result) => result.error)?.error;
      if (profilesError) throw profilesError;
      if (contactsError) throw contactsError;
      const profiles = profileResults.flatMap((result) => result.data ?? []);
      const contacts = contactResults.flatMap((result) => result.data ?? []);
      const owners = new Map(
        profiles.map((profile) => [profile.id, profile]),
      );
      const ownerContacts = new Map(
        contacts.map((contact) => [contact.venue_id, contact]),
      );

      res.json({
        properties: properties.map(({ owner_id, ...property }) => {
          const owner = owners.get(owner_id);
          const contact = ownerContacts.get(property.id);
          return {
            ...property,
            owner_name: contact
              ? contact.contact_name
              : owner?.full_name || null,
            owner_mobile: contact
              ? contact.contact_mobile
              : owner?.mobile || null,
            owner_email: contact ? contact.contact_email : owner?.email || null,
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: update a property's private contact details without changing its owner account.
adminRouter.patch(
  "/properties/:venueId/owner-contact",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const { venueId } = req.params;
      const contactName =
        typeof req.body?.contact_name === "string"
          ? req.body.contact_name.trim()
          : "";
      const contactMobile =
        typeof req.body?.contact_mobile === "string"
          ? req.body.contact_mobile.trim()
          : "";
      const contactEmail =
        typeof req.body?.contact_email === "string"
          ? req.body.contact_email.trim().toLowerCase()
          : "";

      if (!UUID_PATTERN.test(venueId)) {
        res.status(400).json({ error: "venueId must be a valid venue ID" });
        return;
      }
      if (
        contactName.length > 200 ||
        contactMobile.length > 40 ||
        contactEmail.length > 254 ||
        (contactEmail !== "" &&
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail))
      ) {
        res.status(400).json({
          error: "Contact name, phone, and email must be valid when provided",
        });
        return;
      }

      const { data, error } = await req.client!.rpc(
        "admin_update_venue_owner_contact",
        {
          p_venue_id: venueId,
          p_contact_name: contactName,
          p_contact_mobile: contactMobile,
          p_contact_email: contactEmail,
        },
      );
      if (error) {
        if (
          (error.code === "PGRST202" || error.code === "42883") &&
          error.message.includes("admin_update_venue_owner_contact")
        ) {
          res.status(503).json({
            error:
              "Property contact editing is not installed yet. Run the latest supabase/verified_listing_payment.sql in the Supabase SQL Editor, then try again.",
          });
          return;
        }
        throw error;
      }

      res.json({ contact: data });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get(
  "/verification-team/access",
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      if (req.user!.isAdmin) {
        res.json({ enabled: true, is_admin: true });
        return;
      }
      const { data, error } = await req
        .client!.from("excel_verification_assignments")
        .select("batch_id")
        .eq("verifier_id", req.user!.id)
        .eq("active", true)
        .limit(1);
      if (error) {
        if (
          (error.code === "42P01" || error.code === "PGRST205") &&
          error.message.includes("excel_verification_assignments")
        ) {
          res.status(503).json({
            error:
              "Verification team access is not installed yet. Run the updated supabase/excel_upload_team.sql script.",
          });
          return;
        }
        throw error;
      }
      res.json({ enabled: Boolean(data?.length), is_admin: false });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get(
  "/verification-team/batches",
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const isAdmin = Boolean(req.user!.isAdmin);
      let batchQuery = req
        .client!.from("excel_venue_import_batches")
        .select(
          "id, owner_admin_id, uploader_id, uploader_name, uploader_email, total_rows, imported_rows, status, created_at, finalized_at, approved_by, approved_at",
        )
        .order("created_at", { ascending: false });

      if (isAdmin) {
        batchQuery = batchQuery.eq("owner_admin_id", req.user!.id);
      } else {
        const { data: assignments, error: assignmentsError } = await req
          .client!.from("excel_verification_assignments")
          .select("batch_id, verifier_id, active, assigned_at")
          .eq("verifier_id", req.user!.id)
          .eq("active", true);
        if (assignmentsError) throw assignmentsError;
        const assignedBatchIds = (assignments ?? []).map(
          (item) => item.batch_id,
        );
        if (!assignedBatchIds.length) {
          res.json({ batches: [], is_admin: false });
          return;
        }
        batchQuery = batchQuery.in("id", assignedBatchIds);
      }

      const { data: batches, error: batchesError } = await batchQuery;
      if (batchesError) throw batchesError;
      const rows = batches ?? [];
      if (!rows.length) {
        res.json({ batches: [], is_admin: isAdmin });
        return;
      }

      const batchIds = rows.map((batch) => batch.id);
      const approvedByIds = rows
        .map((batch) => batch.approved_by)
        .filter((id): id is string => Boolean(id));
      const [assignmentsResult, approvalProfilesResult] = await Promise.all([
        req
          .client!.from("excel_verification_assignments")
          .select("batch_id, verifier_id, active, assigned_at")
          .in("batch_id", batchIds),
        approvedByIds.length
          ? req
              .client!.from("profiles")
              .select("id, full_name, email, mobile")
              .in("id", approvedByIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (assignmentsResult.error) throw assignmentsResult.error;
      if (approvalProfilesResult.error) throw approvalProfilesResult.error;

      const assignments = assignmentsResult.data ?? [];
      const profileIds = [
        ...new Set([
          ...assignments.map((assignment) => assignment.verifier_id),
          ...rows
            .map((batch) => batch.uploader_id)
            .filter((id): id is string => Boolean(id)),
        ]),
      ];
      const { data: profiles, error: profilesError } = profileIds.length
        ? await req
            .client!.from("profiles")
            .select("id, full_name, email, mobile")
            .in("id", profileIds)
        : { data: [], error: null };
      if (profilesError) throw profilesError;
      const profileById = new Map(
        [...(profiles ?? []), ...(approvalProfilesResult.data ?? [])].map(
          (profile) => [profile.id, profile],
        ),
      );
      const assignmentByBatchId = new Map(
        assignments.map((assignment) => [
          assignment.batch_id,
          {
            ...assignment,
            profile: profileById.get(assignment.verifier_id) ?? null,
          },
        ]),
      );
      res.json({
        batches: rows.map((batch) => ({
          ...batch,
          uploader: {
            id: batch.uploader_id,
            full_name: batch.uploader_name,
            email: batch.uploader_email,
          },
          approved_by_profile: batch.approved_by
            ? (profileById.get(batch.approved_by) ?? null)
            : null,
          assignment: assignmentByBatchId.get(batch.id) ?? null,
        })),
        is_admin: isAdmin,
      });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  "/verification-team/batches/:batchId/finalize",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      if (!UUID_PATTERN.test(req.params.batchId)) {
        res.status(400).json({ error: "A valid batch ID is required" });
        return;
      }
      const { data, error } = await req.client!.rpc(
        "finalize_excel_import_batch",
        {
          p_batch_id: req.params.batchId,
        },
      );
      if (error) throw error;
      res.json({ batch: data });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  "/verification-team/batches/:batchId/approve",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      if (!UUID_PATTERN.test(req.params.batchId)) {
        res.status(400).json({ error: "A valid batch ID is required" });
        return;
      }
      const { data, error } = await req.client!.rpc(
        "approve_excel_import_batch",
        {
          p_batch_id: req.params.batchId,
        },
      );
      if (error) {
        if (error.code === "22023") {
          res.status(409).json({ error: error.message });
          return;
        }
        if (error.code === "42501") {
          res.status(403).json({ error: error.message });
          return;
        }
        if (
          (error.code === "PGRST202" || error.code === "42883") &&
          error.message.includes("approve_excel_import_batch")
        ) {
          res.status(503).json({
            error:
              "Batch approval is not installed yet. Run the updated supabase/excel_upload_team.sql script.",
          });
          return;
        }
        throw error;
      }
      res.json({ batch: data });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  "/verification-team/batches/:batchId/assignment",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      if (!UUID_PATTERN.test(req.params.batchId)) {
        res.status(400).json({ error: "A valid batch ID is required" });
        return;
      }
      const email =
        typeof req.body?.email === "string"
          ? req.body.email.trim().toLowerCase()
          : "";
      if (!isEmail(email)) {
        res
          .status(400)
          .json({ error: "Enter the verifier's registered account email" });
        return;
      }
      const { data: profile, error: profileError } = await req
        .client!.from("profiles")
        .select("id, full_name, email, mobile")
        .ilike("email", email)
        .maybeSingle();
      if (profileError) throw profileError;
      if (!profile || profile.email.toLowerCase() !== email) {
        res.status(404).json({
          error:
            "No account found with that email. Ask the verifier to sign up first.",
        });
        return;
      }
      const { data, error } = await req.client!.rpc(
        "assign_excel_batch_verifier",
        {
          p_batch_id: req.params.batchId,
          p_verifier_id: profile.id,
        },
      );
      if (error) throw error;
      res.json({ assignment: data, verifier: profile });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.delete(
  "/verification-team/batches/:batchId/assignment",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      if (!UUID_PATTERN.test(req.params.batchId)) {
        res.status(400).json({ error: "A valid batch ID is required" });
        return;
      }
      const { data, error } = await req.client!.rpc(
        "revoke_excel_batch_verifier",
        {
          p_batch_id: req.params.batchId,
        },
      );
      if (error) throw error;
      res.json({ assignment: data });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get(
  "/verification-team/batches/:batchId/properties",
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      if (!UUID_PATTERN.test(req.params.batchId)) {
        res.status(400).json({ error: "A valid batch ID is required" });
        return;
      }
      const { data, error } = await req.client!.rpc(
        "get_excel_verification_batch_properties",
        { p_batch_id: req.params.batchId },
      );
      if (error) throw error;
      const { data: edits, error: editsError } = await req
        .client!.from("excel_verification_contact_edits")
        .select(
          "id, venue_id, property_code, venue_name, uploader_name, uploader_email, verifier_name, verifier_email, old_contact_name, old_contact_mobile, old_contact_email, new_contact_name, new_contact_mobile, new_contact_email, created_at",
        )
        .eq("batch_id", req.params.batchId)
        .order("created_at", { ascending: false });
      if (editsError) throw editsError;
      res.json({ properties: data ?? [], edits: edits ?? [] });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.patch(
  "/verification-team/batches/:batchId/properties/:venueId/contact",
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const { batchId, venueId } = req.params;
      if (!UUID_PATTERN.test(batchId) || !UUID_PATTERN.test(venueId)) {
        res
          .status(400)
          .json({ error: "Valid batch and property IDs are required" });
        return;
      }
      const contactName =
        typeof req.body?.contact_name === "string"
          ? req.body.contact_name.trim()
          : "";
      const contactMobile =
        typeof req.body?.contact_mobile === "string"
          ? req.body.contact_mobile.trim()
          : "";
      const contactEmail =
        typeof req.body?.contact_email === "string"
          ? req.body.contact_email.trim().toLowerCase()
          : "";
      if (
        contactName.length > 200 ||
        contactMobile.length > 40 ||
        contactEmail.length > 254 ||
        (contactEmail !== "" &&
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail))
      ) {
        res
          .status(400)
          .json({ error: "Contact details must be valid when provided" });
        return;
      }

      const { data, error } = await req.client!.rpc(
        "update_excel_verification_contact",
        {
          p_batch_id: batchId,
          p_venue_id: venueId,
          p_contact_name: contactName,
          p_contact_mobile: contactMobile,
          p_contact_email: contactEmail,
        },
      );
      if (error) throw error;
      res.json({ contact: data });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.patch(
  "/verification-team/batches/:batchId/properties/:venueId/listing",
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const { batchId, venueId } = req.params;
      if (!UUID_PATTERN.test(batchId) || !UUID_PATTERN.test(venueId)) {
        res
          .status(400)
          .json({ error: "Valid batch and property IDs are required" });
        return;
      }
      const fields = [
        "name",
        "category",
        "film_category",
        "city",
        "state",
        "area",
        "pincode",
        "address",
        "gst_number",
        "description",
      ] as const;
      const arrays = [
        "subcategory",
        "film_subcategory",
        "amenities",
        "suitable_for",
        "booking_purposes",
        "booking_restrictions",
      ] as const;
      const listing = req.body as Record<string, unknown> | undefined;
      if (
        !listing ||
        typeof listing !== "object" ||
        fields.some((field) => typeof listing[field] !== "string") ||
        arrays.some(
          (field) =>
            !Array.isArray(listing[field]) ||
            !(listing[field] as unknown[]).every(
              (item) => typeof item === "string",
            ),
        )
      ) {
        res.status(400).json({
          error: "Provide all listing details in the expected format",
        });
        return;
      }
      const normalized = Object.fromEntries(
        fields.map((field) => [field, (listing[field] as string).trim()]),
      );
      if (
        (normalized.name as string).length > 120 ||
        (normalized.category as string).length > 120 ||
        (normalized.film_category as string).length > 120 ||
        (normalized.city as string).length > 120 ||
        (normalized.state as string).length > 120 ||
        (normalized.area as string).length > 120 ||
        (normalized.pincode as string).length > 6 ||
        ((normalized.pincode as string) !== "" &&
          !/^[1-9][0-9]{5}$/.test(normalized.pincode as string)) ||
        (normalized.address as string).length > 240 ||
        (normalized.gst_number as string).length > 20 ||
        (normalized.description as string).length > 600 ||
        arrays.some(
          (field) =>
            (listing[field] as string[]).length >
              (field === "suitable_for"
                ? 2
                : field === "booking_restrictions"
                  ? 8
                  : 50) ||
            (listing[field] as string[]).some(
              (item) => !item.trim() || item.length > 120,
            ),
        ) ||
        (listing.suitable_for as string[]).some(
          (purpose) => !LISTING_PURPOSES.includes(purpose),
        )
      ) {
        res
          .status(400)
          .json({ error: "Listing details exceed the allowed limits" });
        return;
      }
      Object.assign(
        normalized,
        Object.fromEntries(arrays.map((field) => [field, listing[field]])),
      );
      const { data, error } = await req.client!.rpc(
        "update_excel_verification_listing",
        {
          p_batch_id: batchId,
          p_venue_id: venueId,
          p_listing: normalized,
        },
      );
      if (error) throw error;
      res.json({ listing: data });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.post(
  "/properties/import",
  requireAuth,
  requireExcelUploadAccess,
  async (req: AuthedRequest, res, next) => {
    try {
      const rows = (req.body as { rows?: unknown } | undefined)?.rows;
      if (
        !Array.isArray(rows) ||
        rows.length === 0 ||
        rows.length > MAX_IMPORT_ROWS
      ) {
        res.status(400).json({
          error: `Upload between 1 and ${MAX_IMPORT_ROWS} venue rows`,
        });
        return;
      }
      const ownerAdminId = req.user!.isAdmin
        ? req.user!.id
        : req.user!.excelUploadOwnerAdminId;
      if (!ownerAdminId) {
        res.status(403).json({
          error: "Excel upload access is not assigned to an admin account",
        });
        return;
      }

      const { data: batchId, error: batchError } = await req.client!.rpc(
        "create_excel_import_batch",
        {
          p_owner_admin_id: ownerAdminId,
          p_total_rows: rows.length,
        },
      );
      if (batchError) {
        if (
          (batchError.code === "PGRST202" || batchError.code === "42883") &&
          batchError.message.includes("create_excel_import_batch")
        ) {
          res.status(503).json({
            error:
              "Excel batch approval is not installed yet. Run the updated supabase/excel_upload_team.sql script.",
          });
          return;
        }
        throw batchError;
      }
      if (typeof batchId !== "string" || !UUID_PATTERN.test(batchId)) {
        throw new Error(
          "Creating the Excel import batch returned an invalid batch ID",
        );
      }

      const results: Array<{
        row: number;
        success: boolean;
        venue_id?: string;
        property_code?: string;
        error?: string;
      }> = new Array(rows.length);
      for (
        let batchStart = 0;
        batchStart < rows.length;
        batchStart += IMPORT_CONCURRENCY
      ) {
        await Promise.all(
          rows
            .slice(batchStart, batchStart + IMPORT_CONCURRENCY)
            .map(async (row, batchIndex) => {
              const index = batchStart + batchIndex;
              if (!validateVenueImportRow(row)) {
                results[index] = {
                  row: index + 2,
                  success: false,
                  error: "Row data is invalid or incomplete",
                };
                return;
              }

              const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
              const venueName = row.name?.trim() || "Details pending";
              const payload = {
                name: venueName,
                slug: `${slugify(venueName)}-${suffix}`,
                category: row.category?.trim() || "",
                subcategory: (row.subcategory ?? []).map((item) => item.trim()),
                film_subcategory: (row.film_subcategory ?? []).map((item) =>
                  item.trim(),
                ),
                city: row.city?.trim() || "",
                state: row.state?.trim() || "",
                area: row.area?.trim() || "",
                pincode: row.pincode?.trim() || "",
                address: row.address?.trim() || "",
                description: row.description?.trim() || "",
                gst_number: row.gst_number?.trim() || "",
                film_category: row.film_category?.trim() || "",
                amenities: (row.amenities ?? []).map((item) => item.trim()),
                suitable_for: row.suitable_for ?? [],
                booking_purposes: (row.booking_purposes ?? []).map((item) =>
                  item.trim(),
                ),
                booking_restrictions: (row.booking_restrictions ?? []).map(
                  (item) => item.trim(),
                ),
                photos: [],
              };
              try {
                const { data, error } = await req.client!.rpc(
                  "create_excel_import_venue",
                  {
                    p_owner_admin_id: ownerAdminId,
                    p_batch_id: batchId,
                    p_venue: payload,
                    p_contact_name: row.owner_contact_name?.trim() || null,
                    p_contact_mobile: row.owner_contact_mobile?.trim() || null,
                    p_contact_email:
                      row.owner_contact_email?.trim().toLowerCase() || null,
                  },
                );
                if (error) {
                  if (
                    (error.code === "PGRST202" || error.code === "42883") &&
                    error.message.includes("create_excel_import_venue")
                  ) {
                    throw new Error(
                      "Excel upload team access is not installed yet. Run supabase/excel_upload_team.sql in the Supabase SQL Editor.",
                    );
                  }
                  throw error;
                }
                const venue = Array.isArray(data) ? data[0] : data;
                if (!venue?.id)
                  throw new Error("Venue creation returned no listing");
                results[index] = {
                  row: index + 2,
                  success: true,
                  venue_id: venue.id,
                  property_code: venue.property_code,
                };
              } catch (error) {
                const errorMessage =
                  error instanceof Error
                    ? error.message
                    : typeof error === "object" &&
                        error !== null &&
                        "message" in error &&
                        typeof error.message === "string"
                      ? error.message
                      : "Could not create venue";
                results[index] = {
                  row: index + 2,
                  success: false,
                  error: errorMessage,
                };
              }
            }),
        );
      }

      const { data: finalizedBatch, error: finalizeError } =
        await req.client!.rpc("finalize_excel_import_batch", {
          p_batch_id: batchId,
        });
      if (finalizeError) throw finalizeError;

      res.json({
        batch_id: batchId,
        batch_status: finalizedBatch?.status ?? "processing",
        imported: results.filter((result) => result.success).length,
        results,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: refresh just the audit log (used after a moderation action).
adminRouter.get(
  "/audit-log",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const { data, error } = await req
        .client!.from("audit_log")
        .select(AUDIT_COLUMNS)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      res.json({ audit: data });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: every property with its full detail sheet plus the enquiries filed against it.
adminRouter.get(
  "/property-leads",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const [properties, leads] = await Promise.all([
        req
          .client!.from("venues")
          .select(
            "id, property_code, name, category, subcategory, city, state, area, address, capacity, starting_price, parking, description, amenities, suitable_for, booking_purposes, booking_restrictions, photos, status, created_at",
          )
          .order("property_code"),
        req
          .client!.from("leads")
          .select(
            "id, lead_code, property_code, venue_id, venue_name, customer_name, purpose, event_date, budget, guest_count, message, status, created_at",
          )
          .order("created_at", { ascending: false }),
      ]);

      if (properties.error) throw properties.error;
      if (leads.error) throw leads.error;

      res.json({
        properties: properties.data,
        leads: await withLeadContacts(req.client!, leads.data),
      });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: who currently holds the read-only "team" role.
adminRouter.get(
  "/team",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const { data: roles, error } = await req
        .client!.from("user_roles")
        .select("user_id")
        .eq("role", "team");
      if (error) throw error;

      const ids = (roles ?? []).map(
        (row) => (row as { user_id: string }).user_id,
      );
      if (ids.length === 0) {
        res.json({ members: [] });
        return;
      }

      const { data: profiles, error: profilesError } = await req
        .client!.from("profiles")
        .select("id, full_name, email, mobile, auto_lead_contact")
        .in("id", ids);
      if (profilesError) throw profilesError;

      res.json({
        members: ids.map((id) => {
          const profile = (profiles ?? []).find(
            (p) => (p as { id: string }).id === id,
          );
          return {
            id,
            full_name: "",
            email: "",
            mobile: "",
            auto_lead_contact: false,
            ...(profile ?? {}),
          };
        }),
      });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: accounts with automatic lead-contact access enabled.
adminRouter.get(
  "/lead-contact-access",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const { data, error } = await req
        .client!.from("profiles")
        .select("id, full_name, email, mobile, auto_lead_contact")
        .eq("auto_lead_contact", true)
        .order("full_name", { ascending: true })
        .order("id", { ascending: true });
      if (error) throw error;
      res.json({ accounts: data ?? [] });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: grant or revoke automatic lead-contact access for any account.
adminRouter.patch(
  "/lead-contact-access/:userId",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const autoLeadContact = req.body?.auto_lead_contact;
      if (!UUID_PATTERN.test(req.params.userId)) {
        res.status(400).json({ error: "userId must be a valid account ID" });
        return;
      }
      if (typeof autoLeadContact !== "boolean") {
        res
          .status(400)
          .json({ error: "auto_lead_contact must be true or false" });
        return;
      }
      const { data, error } = await req.client!.rpc(
        "admin_set_lead_contact_access",
        {
          p_owner_id: req.params.userId,
          p_auto_lead_contact: autoLeadContact,
        },
      );
      if (error) {
        if (
          (error.code === "PGRST202" || error.code === "42883") &&
          error.message.includes("admin_set_lead_contact_access")
        ) {
          res.status(503).json({
            error:
              "Lead access management is not installed in the database yet. Run the latest supabase/account_photo_limits.sql in the Supabase SQL Editor, then try again.",
          });
          return;
        }
        throw error;
      }
      res.json({ account: data });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: grant the team role to an existing account, looked up by its email.
adminRouter.post(
  "/team",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const email = String(req.body?.email ?? "")
        .trim()
        .toLowerCase();
      if (!email) {
        res.status(400).json({ error: "Email is required" });
        return;
      }

      const { data: profile, error: profileError } = await req
        .client!.from("profiles")
        .select("id, full_name, email, mobile")
        .ilike("email", email)
        .maybeSingle();
      if (profileError) throw profileError;
      if (!profile) {
        res.status(404).json({
          error: "No account found with that email. Ask them to sign up first.",
        });
        return;
      }

      const memberId = (profile as { id: string }).id;
      const { error } = await req
        .client!.from("user_roles")
        .upsert(
          { user_id: memberId, role: "team" },
          { onConflict: "user_id,role" },
        );
      if (error) throw error;

      res.status(201).json({ member: profile });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: toggle automatic lead-contact approval for one team member.
adminRouter.patch(
  "/team/:userId",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const autoLeadContact = Boolean(req.body?.auto_lead_contact);
      const { data, error } = await req
        .client!.from("profiles")
        .update({ auto_lead_contact: autoLeadContact })
        .eq("id", req.params.userId)
        .select("id, full_name, email, mobile, auto_lead_contact")
        .single();
      if (error) throw error;
      res.json({ member: data });
    } catch (err) {
      next(err);
    }
  },
);

// Admin: revoke the team role.
adminRouter.delete(
  "/team/:userId",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const { error } = await req
        .client!.from("user_roles")
        .delete()
        .eq("user_id", req.params.userId)
        .eq("role", "team");
      if (error) throw error;
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  },
);
