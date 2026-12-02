import { Router } from "express";
import { withLeadContacts } from "../lib/leadContacts.js";
import { requireAdmin, requireAuth, type AuthedRequest } from "../middleware/auth.js";

export const adminRouter = Router();

const AUDIT_COLUMNS = "id, action, entity_type, entity_id, entity_label, from_value, to_value, created_at, actor_id";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Admin: combined dashboard data (venues, leads, subscriptions, payments, audit log) in one call.
adminRouter.get("/overview", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const client = req.client!;
    const [venues, leads, subscriptions, payments, audit] = await Promise.all([
      client
        .from("venues")
        .select("id, property_code, slug, name, city, state, area, pincode, category, subcategory, film_category, film_subcategory, capacity, starting_price, parking, description, amenities, suitable_for, booking_purposes, booking_restrictions, photos, video_url, map_query, status, featured, featured_order, created_at")
        .order("created_at", { ascending: false }),
      client
        .from("leads")
        .select("id, lead_code, property_code, customer_name, purpose, budget, status, venue_name, venue_id, message, created_at")
        .order("created_at", { ascending: false }),
      client.from("subscriptions").select("id, owner_id, status, expires_on, invoice_number"),
      client.from("payments").select("*").order("created_at", { ascending: false }),
      client.from("audit_log").select(AUDIT_COLUMNS).order("created_at", { ascending: false }).limit(500),
    ]);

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
});

// Admin: property code directory.
adminRouter.get("/properties", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const { data, error } = await req.client!
      .from("venues")
      .select("id, owner_id, property_code, name, city, state, category, suitable_for, status")
      .order("created_at")
      .order("id");
    if (error) throw error;
    const properties = data ?? [];
    const ownerIds = [...new Set(properties.map((property) => property.owner_id))];
    if (ownerIds.length === 0) {
      res.json({ properties: [] });
      return;
    }

    const [{ data: profiles, error: profilesError }, { data: contacts, error: contactsError }] =
      await Promise.all([
        req.client!
          .from("profiles")
          .select("id, full_name, mobile, email")
          .in("id", ownerIds),
        req.client!
          .from("venue_owner_contacts")
          .select("venue_id, contact_name, contact_mobile, contact_email")
          .in("venue_id", properties.map((property) => property.id)),
      ]);
    if (profilesError) throw profilesError;
    if (contactsError) throw contactsError;
    const owners = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
    const ownerContacts = new Map((contacts ?? []).map((contact) => [contact.venue_id, contact]));

    res.json({
      properties: properties.map(({ owner_id, ...property }) => {
        const owner = owners.get(owner_id);
        const contact = ownerContacts.get(property.id);
        return {
          ...property,
          owner_name: contact?.contact_name || owner?.full_name || null,
          owner_mobile: contact?.contact_mobile || owner?.mobile || null,
          owner_email: contact?.contact_email || owner?.email || null,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// Admin: update a property's private contact details without changing its owner account.
adminRouter.patch(
  "/properties/:venueId/owner-contact",
  requireAuth,
  requireAdmin,
  async (req: AuthedRequest, res, next) => {
    try {
      const { venueId } = req.params;
      const contactName =
        typeof req.body?.contact_name === "string" ? req.body.contact_name.trim() : "";
      const contactMobile =
        typeof req.body?.contact_mobile === "string" ? req.body.contact_mobile.trim() : "";
      const contactEmail =
        typeof req.body?.contact_email === "string"
          ? req.body.contact_email.trim().toLowerCase()
          : "";

      if (!UUID_PATTERN.test(venueId)) {
        res.status(400).json({ error: "venueId must be a valid venue ID" });
        return;
      }
      if (
        !contactName ||
        contactName.length > 200 ||
        !contactMobile ||
        contactMobile.length > 40 ||
        !contactEmail ||
        contactEmail.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)
      ) {
        res.status(400).json({
          error: "A valid owner name, phone number, and email address are required",
        });
        return;
      }

      const { data, error } = await req.client!.rpc("admin_update_venue_owner_contact", {
        p_venue_id: venueId,
        p_contact_name: contactName,
        p_contact_mobile: contactMobile,
        p_contact_email: contactEmail,
      });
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

// Admin: refresh just the audit log (used after a moderation action).
adminRouter.get("/audit-log", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const { data, error } = await req.client!
      .from("audit_log")
      .select(AUDIT_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    res.json({ audit: data });
  } catch (err) {
    next(err);
  }
});

// Admin: every property with its full detail sheet plus the enquiries filed against it.
adminRouter.get("/property-leads", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const [properties, leads] = await Promise.all([
      req.client!
        .from("venues")
        .select(
          "id, property_code, name, category, subcategory, city, state, area, address, capacity, starting_price, parking, description, amenities, suitable_for, booking_purposes, booking_restrictions, photos, status, created_at",
        )
        .order("property_code"),
      req.client!
        .from("leads")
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
});

// Admin: who currently holds the read-only "team" role.
adminRouter.get("/team", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const { data: roles, error } = await req.client!
      .from("user_roles")
      .select("user_id")
      .eq("role", "team");
    if (error) throw error;

    const ids = (roles ?? []).map((row) => (row as { user_id: string }).user_id);
    if (ids.length === 0) {
      res.json({ members: [] });
      return;
    }

    const { data: profiles, error: profilesError } = await req.client!
      .from("profiles")
      .select("id, full_name, email, mobile, auto_lead_contact")
      .in("id", ids);
    if (profilesError) throw profilesError;

    res.json({
      members: ids.map((id) => {
        const profile = (profiles ?? []).find((p) => (p as { id: string }).id === id);
        return { id, full_name: "", email: "", mobile: "", auto_lead_contact: false, ...(profile ?? {}) };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// Admin: accounts with automatic lead-contact access enabled.
adminRouter.get("/lead-contact-access", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const { data, error } = await req.client!
      .from("profiles")
      .select("id, full_name, email, mobile, auto_lead_contact")
      .eq("auto_lead_contact", true)
      .order("full_name", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    res.json({ accounts: data ?? [] });
  } catch (err) {
    next(err);
  }
});

// Admin: grant or revoke automatic lead-contact access for any account.
adminRouter.patch("/lead-contact-access/:userId", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const autoLeadContact = req.body?.auto_lead_contact;
    if (!UUID_PATTERN.test(req.params.userId)) {
      res.status(400).json({ error: "userId must be a valid account ID" });
      return;
    }
    if (typeof autoLeadContact !== "boolean") {
      res.status(400).json({ error: "auto_lead_contact must be true or false" });
      return;
    }
    const { data, error } = await req.client!.rpc("admin_set_lead_contact_access", {
      p_owner_id: req.params.userId,
      p_auto_lead_contact: autoLeadContact,
    });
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
});

// Admin: grant the team role to an existing account, looked up by its email.
adminRouter.post("/team", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: "Email is required" });
      return;
    }

    const { data: profile, error: profileError } = await req.client!
      .from("profiles")
      .select("id, full_name, email, mobile")
      .ilike("email", email)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile) {
      res.status(404).json({ error: "No account found with that email. Ask them to sign up first." });
      return;
    }

    const memberId = (profile as { id: string }).id;
    const { error } = await req.client!
      .from("user_roles")
      .upsert({ user_id: memberId, role: "team" }, { onConflict: "user_id,role" });
    if (error) throw error;

    res.status(201).json({ member: profile });
  } catch (err) {
    next(err);
  }
});

// Admin: toggle automatic lead-contact approval for one team member.
adminRouter.patch("/team/:userId", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const autoLeadContact = Boolean(req.body?.auto_lead_contact);
    const { data, error } = await req.client!
      .from("profiles")
      .update({ auto_lead_contact: autoLeadContact })
      .eq("id", req.params.userId)
      .select("id, full_name, email, mobile, auto_lead_contact")
      .single();
    if (error) throw error;
    res.json({ member: data });
  } catch (err) {
    next(err);
  }
});

// Admin: revoke the team role.
adminRouter.delete("/team/:userId", requireAuth, requireAdmin, async (req: AuthedRequest, res, next) => {
  try {
    const { error } = await req.client!
      .from("user_roles")
      .delete()
      .eq("user_id", req.params.userId)
      .eq("role", "team");
    if (error) throw error;
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});
