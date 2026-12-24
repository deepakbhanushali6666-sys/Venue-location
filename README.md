# Venue Business

VENUES LOCATION — a venue & film-shooting-location listings platform, split
into an independent frontend (SPA) and backend (REST API), both talking to
a shared Supabase project (Postgres + Auth + Storage).

See [`decisions.md`](decisions.md) for why the project is structured this
way, and [`flow.md`](flow.md) for how visitors, owners and admins actually
use the site.

## Structure

```
frontend/   React + TanStack Router SPA (Vite)
backend/    Express + TypeScript REST API
supabase/   migration.sql — full schema for a fresh Supabase project
```

## Setup

### 1. Database

Run [`supabase/migration.sql`](supabase/migration.sql) once in your Supabase
project's SQL editor. It creates every table, function, trigger, RLS policy
and the `venue-photos` storage bucket.

For account-wide subscription upgrades, run these scripts in order for both
new and existing databases:

1. [`supabase/verified_listing_payment.sql`](supabase/verified_listing_payment.sql)
2. [`supabase/account_photo_limits.sql`](supabase/account_photo_limits.sql)

Re-run the updated `account_photo_limits.sql` on existing databases before
deploying this version. It adds the admin-only, atomic account plan activation
function and the profile auto-lead-contact setting; it does not delete existing
data.

The updated `verified_listing_payment.sql` also creates a private
`venue_owner_contacts` table. Run it again on existing databases before
deploying the matching app code. Each venue form saves its owner name, phone,
and email against that property (not on the public venue record); these contact
fields may be blank and can be completed later. The Property Codes page shows
the saved values for each code, falling back to the account profile only for
older listings that predate this change.

After `migration.sql`, run
[`supabase/lead_contact_access.sql`](supabase/lead_contact_access.sql) on fresh
and existing databases before deploying owner dashboards that load leads. The
`/api/leads` endpoint uses its `lead_contacts` function to return masked or
authorized contact details; without this function, requests returning leads
fail.

Admins can update a property's contact details from **Property Codes** without
changing the associated owner's account or login information. Run the latest
`verified_listing_payment.sql` on existing databases before deploying this
admin contact editor; it makes the per-property contact fields nullable without
deleting existing values. A blank editor field clears only that property's
contact value. The Transfer Property page prefills those contact details
for account lookup; transfers still require an existing account whose registered
email or phone matches. Re-run `venue_owner_transfers.sql` on existing databases
so the transferred property's contact record remains accessible to its new owner.
After `migration.sql` and `verified_listing_payment.sql`, run
`venue_owner_transfers.sql` on fresh databases before using ownership transfers
as well.

Admins can show or hide a positive property price from public venue and film
location pages. A price of zero is always hidden; it becomes visible when an
owner later enters a positive price unless an admin has manually hidden it.
Listings without a visible positive price are excluded when a budget filter is
active. Run the updated `migration.sql` on existing databases to add the
visibility setting.

Admins and authorized uploaders can bulk-create pending venue listings from
**Admin Panel > Excel Venue Upload**. Download the workbook template, add one
property per row on the **Venue Listings** sheet, then upload an `.xlsx` workbook
or `.csv` with matching headers (up to 1,000 rows). Every field is optional;
unknown category, location, and list values are retained for later review.
Rows without a venue name are created with the placeholder **Details pending**.
Photos are not included and must be added manually. Imported listings initially
belong to the importing admin; use **Transfer Property** once the actual owner
has an account.

To grant upload-only access to staff, first run
[`supabase/excel_upload_team.sql`](supabase/excel_upload_team.sql) after
`migration.sql`, `verified_listing_payment.sql`, `venue_dual_categories.sql`,
`venue_location_fields.sql`, and `location_states.sql`.
From **Admin Panel >
Excel Upload Team & Activity**, an admin can look up an existing account by
email, preview the account details, then grant or revoke Excel upload access.
The staff member must sign up before access can be granted. They can use the
Excel Venue Upload page only; the backend independently checks their active
membership for every import. Imported venues remain owned by the granting
admin, while a protected import record stores the uploader and timestamp.
The team page provides per-member and daily upload charts plus a paginated
property history. Revoking a member never removes or transfers their
previously imported properties.

The Excel upload team SQL also creates a batch for each workbook. After all rows
import successfully, an admin can open **Admin Panel > Verification Team** and
approve the batch in one action; approval changes each retained unique property
from pending to approved in one database transaction. A batch with failed or
missing rows is marked incomplete and cannot be approved together. Admins can
assign a completed batch to a verifier's existing account by email. Verifiers
can edit listing details and property contacts for currently assigned batches,
including after approval makes the listings public. Each contact change records
the verifier, original uploader, property, time, and previous/new contact
values. Listing changes are recorded in the venue audit log. Photos are managed
separately. Admins can revoke or replace the assignment at any time.

On databases where `excel_upload_team.sql` was already applied, re-run the
updated script before deploying batch imports, approve-all, or verification
access. It updates the approval checks to delete pending duplicate copies from
the current upload using normalized name/city/state/address matches, keep
existing listings (or the oldest copy within the batch), and approve the
remaining unique properties. Duplicate upload rows, their import records,
contacts, verification contact edits, and venue audit entries are removed; the
batch retains its original uploaded-row total and reports the number of unique
properties kept.
The script also schedules daily cleanup of `processing` or `incomplete` batches
older than seven days. Successfully imported properties and import records are
retained with their expired batch link cleared; other verification edit history
is retained without that batch link.
The cleanup uses Supabase's `pg_cron` extension.

The dashboard lets an owner upgrade or renew their account plan. Basic accounts
allow 10 photos per property, the INR 3,650 annual plan allows 20, and the
INR 36,500 annual plan allows 60. One verified subscription covers all existing
and future properties; pending or rejected payments do not increase the limit.
Verification updates the account without replacing existing listings or photos.
New properties within an active account's allowance do not need another payment.
Expiry keeps existing photos, but further uploads above the free allowance require
renewal. Upgrades charge the full selected annual price (no proration); verification
uses the existing renewal rule of extending a future expiry by one year.
The database enforces the allowance even for direct Supabase writes and restricts
subscription activation to admins/payment verification. Deploy both applications
after applying the SQL scripts.

Admins can open **Subscriptions** from the admin panel (`/subscriptions`) to
view purchased account plans, owner name, phone, email, exact property counts
(including pending/rejected listings), current photo allowance, status, dates
and latest invoice number (plain text, without a download option).
The table is admin-only and paginated. Admins can search for an account by email,
review its profile and current plan, select an annual plan, and choose whether
lead phone/email auto-approval is enabled. A confirmation preview is required
before activation. Manual admin activation does not collect payment or issue an
invoice; it activates for one year, extending an existing future expiry by one
year. Admins can separately preview and confirm changes to lead-contact
auto-approval or cancel a subscription. Cancelling leaves the subscription
record and lead-contact setting intact; turning auto-approval off immediately
revokes the account's automatic access to lead phone numbers and emails for its
own properties. Pending payments still use the payment-verification flow.

Admins can also open **Lead Access** (`/lead-access`) to manage lead-contact
approval separately from subscriptions. Search for an account by email, review
the name, email, and mobile number, then confirm access. The page lists every
account with auto-approval enabled and allows access to be revoked or granted
again without changing the account's subscription.

Payment verification issues an invoice number and activates the subscription.
When submitting a paid plan payment, the owner provides billing name, address,
state/union territory, and an optional GSTIN. These details are saved on that
payment as an invoice snapshot. After an admin verifies payment, the owner can
open **Download GST invoice** in the dashboard and print it or save it as a PDF.
Plan values are before GST: ₹3,650 and ₹36,500. An additional 18% GST is added
to payments, making the current totals ₹4,307 and ₹43,070 respectively.
Intra-state invoices split GST into CGST/SGST and inter-state invoices show
IGST. Re-run the latest `supabase/verified_listing_payment.sql` on existing
databases to install the updated verification behavior. Earlier payments at
the previous GST-inclusive amounts remain valid, and their invoices retain the
original taxable-value calculation.

Run [`supabase/visitors.sql`](supabase/visitors.sql) after the schema setup for
both new and existing projects to enable visitor search capture.

For an existing database, run [`supabase/film_categories.sql`](supabase/film_categories.sql)
once in the Supabase SQL editor before deploying the separate Film Locations
category panel. It copies the current venue categories and subcategories as the
initial film options. Fresh installations only need `migration.sql`.

To enable admin-only enquiry deletion on an existing database, run
[`supabase/admin_lead_delete.sql`](supabase/admin_lead_delete.sql) in the SQL editor.
To restrict venue deletion to admins, also run
[`supabase/admin_venue_delete.sql`](supabase/admin_venue_delete.sql).

The one-time [`supabase/reset_lead_codes.sql`](supabase/reset_lead_codes.sql)
deletes all current leads and lead audit history, then starts new lead IDs at
`OMS-001`. New lead audit entries will use those new IDs. Back up the database
before running it; previously issued IDs may still exist outside the app.

### 2. Backend

```sh
cd backend
npm install
cp .env.example .env   # fill in SUPABASE_URL and SUPABASE_ANON_KEY
npm run dev            # http://localhost:4000
```

No service-role/secret key is required — the backend forwards each user's
own Supabase session token, so Postgres RLS enforces all authorization.

The sign-in page includes **Forgot password?**. Supabase sends a recovery email
back to `/reset-password`, where the user can set a new password. Add the
deployed URL ending in `/reset-password` (and the local development URL when
needed) to Supabase Authentication > URL Configuration > Redirect URLs.

### 3. Frontend

```sh
cd frontend
npm install
cp .env.example .env   # fill in your Supabase + backend API values
npm run dev            # http://localhost:5173
```

## Exploring categories

Each category in the home page's Explore Venues section opens a choice between
Venue Bookings and Film Shooting. The choice opens the corresponding listing
page with the selected category in the URL. The Film Locations category filter
includes shared venue categories as well as film-specific categories, using the
listing's film category when set and its venue category otherwise. Categories
without matching listings show an empty result rather than unrelated properties.

Home page Featured Venues cards also offer a purpose choice, opening the selected
property's details rather than a category listing. Only purposes offered by the
property are enabled. The choice is preserved in the details URL and displayed
beside the enquiry form, and included in submitted enquiry messages and the
WhatsApp enquiry text.

## Visitor search capture

Before viewing venue listings, film-location listings or property details,
visitors enter their name and phone number. Details are remembered in session
storage for the browser session, not placed in URLs. Each page visit or filter
change is saved before results are shown, including category, subcategory,
location, capacity, purpose, budget and event/shoot date when supplied.
The selected date is recorded as a requirement, not an availability guarantee.

The admin panel's Visitors section shows these searches and property visits with
pagination and a refresh button.
The Download CSV button exports all pages, including contact details, UTC
timestamps, search type, property and separate columns for every search
requirement. If records change during pagination, export reports an error so
the admin can retry instead of downloading an incomplete file.
Only admins can read visitor records; public
submission uses a validated write-only database function. A failed save keeps
results behind the gate and offers retry. This is a contact-capture UX, not an
authentication system or protection against direct public API access.

Deploy both frontend and backend after running `supabase/visitors.sql`.
The form discloses that contact details and searches are shared with the team.

To run the visitor API regression tests from `backend`, run `npm run build`
followed by `node --test tests/visitors.test.mjs`.

## Admin access

Sign up with an email listed in the `admin_bootstrap_emails` table (seeded
with `info@venueslocation.com` by the migration) to automatically get the
`admin` role. Otherwise every new sign-up gets the `owner` role.

The admin-only Property Codes page shows each property's current owner's name,
phone number and email from their account profile. Search includes these contact
details; missing profile fields are displayed as "Not provided". The All properties,
Venues and Film Shooting Locations filter works together with search. Properties
listed for both purposes appear under either purpose filter. Deploy both the
backend and frontend for these columns; no database migration is required.

## Deployment

Admin > Team & Advisors supports a **Display order** for each profile: 1 first,
2 second, and so on, independently for Team and Advisors. Edit a profile and save
its order to change public card placement. Equal orders use name ordering;
choose distinct numbers for fixed placement. This uses the existing `sort_order`
column (zero-based internally); no new SQL migration is required.

### Visitor activity analytics

Run [`supabase/visitor_analytics.sql`](supabase/visitor_analytics.sql) after
[`supabase/visitors.sql`](supabase/visitors.sql), then deploy backend/frontend.
Admin > Visitors opens a separate page beside Property Codes. Activity history
and Frequent visitors each paginate 50 rows and support name/phone, activity-type
and inclusive UTC date filters across the full database. CSV exports all matching
activity records, not only the current page. Frequent visitors groups phone
digits (ignoring formatting, not inferring country codes), ranks by recorded
searches/property views, and shows names, counts, distinct properties, first/last
activity and full-history drilldown. These are recorded interactions, not a
count of all site visits or verified unique people.

Property YouTube videos support Shorts, watch, share, embed and live links, as
well as existing video IDs. Save the original link in the property's YouTube
video field; share parameters are excluded from the embedded video ID.

### State-specific cities

For new and existing databases, run
[`supabase/location_states.sql`](supabase/location_states.sql) after the base
schema and before deploying these location changes. It links the known
Maharashtra cities to Maharashtra, leaves other existing cities unassigned,
and allows the same city name in different states. Do not rerun the base schema
on an existing database.

In Admin Panel > Venue Locations, add the state first, then select **State for
cities** before adding a city. Use the state selector beside an existing city
to assign or move it. Unassigned cities are shown for assignment and are not
included when filtering by a specific state. A state with cities cannot be
deleted until its cities have been moved or deleted.

Listing registration and property editors require a state before choosing its
cities. Homepage search, Venue and Film Location filters show only the selected state's cities
in A-Z order and clear the previous city when the state changes. With **All
states**, public filters show all cities. Existing listings with older location
values remain editable without silently removing their saved state/city.

Venue and film-location category lists are displayed alphabetically (A-Z),
including admin lists and fallback venue categories. Newly added or renamed
categories appear in alphabetical position. Subcategory ordering is unchanged.

City choices are displayed alphabetically (A-Z) in search, listing forms and
admin location lists, including fallback cities. Newly added cities appear in
alphabetical position regardless of their stored sort order. State ordering
is unchanged.

The main admin Venues table and the Property Codes page show 20 properties per
page, with First/Previous/Next/Last controls above and below each table. Switching
pages returns to the table heading. Property Codes search and purpose filters
apply to the full loaded list and reset to page one; CSV exports and analytics
continue to use the full list rather than just the visible page.

### Team and advisor photos

In Admin Panel > Team & Advisors, choosing a photo opens a 4:3 crop preview.
Drag to position the face, adjust zoom, then choose **Crop & Upload** and save
the profile. Edit an existing profile and choose **Crop current photo** to
reframe it. Public cards show the complete saved image without automatically
cutting off faces; older portrait images may have padding until recropped.

### Frontend → Vercel

When importing this repo in Vercel:

- **Root Directory**: `frontend`
- **Build Command**: `npm run build` (auto-detected)
- **Output Directory**: `dist` (auto-detected)
- **Environment Variables**: copy every key from `frontend/.env.example`,
  filled with your real Supabase values, plus `VITE_API_URL` pointing at
  your deployed backend's URL (e.g. `https://your-backend.onrender.com/api`)

`frontend/vercel.json` already adds the SPA fallback rewrite needed for
client-side routing (TanStack Router) to work on refresh/direct links.

### Backend → Render (or Railway)

`backend/render.yaml` is a ready-to-use Render Blueprint. On Render:

- **Root Directory**: `backend`
- **Build Command**: `npm install && npm run build`
- **Start Command**: `npm start`
- **Environment Variables**: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (from
  `backend/.env.example`), and `CORS_ORIGIN` set to your deployed frontend's
  URL (e.g. `https://your-app.vercel.app`) — no secret/service-role key
  needed.

Railway needs no special config file — just set the same Root Directory
and environment variables; it auto-detects the Node app from `package.json`.

### After both are live

1. Update the backend's `CORS_ORIGIN` to the real Vercel frontend URL.
2. Update the frontend's `VITE_API_URL` to the real backend URL, then
   redeploy the frontend so the new env var is baked into the build.
