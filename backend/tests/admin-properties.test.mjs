import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { adminRouter } from "../dist/routes/admin.routes.js";
import { requireExcelUploadAccess } from "../dist/middleware/auth.js";

const propertiesRoute = adminRouter.stack.find(
  (layer) => layer.route?.path === "/properties",
).route;
const listProperties = propertiesRoute.stack.at(-1).handle;
const updateOwnerContact = adminRouter.stack
  .find((layer) => layer.route?.path === "/properties/:venueId/owner-contact")
  .route.stack.at(-1).handle;
const importProperties = adminRouter.stack
  .find((layer) => layer.route?.path === "/properties/import")
  .route.stack.at(-1).handle;
const approveVerificationBatch = adminRouter.stack
  .find(
    (layer) =>
      layer.route?.path === "/verification-team/batches/:batchId/approve",
  )
  .route.stack.at(-1).handle;
const updateVerificationListing = adminRouter.stack
  .find(
    (layer) =>
      layer.route?.path ===
      "/verification-team/batches/:batchId/properties/:venueId/listing",
  )
  .route.stack.at(-1).handle;
const previewExcelUploader = adminRouter.stack
  .find((layer) => layer.route?.path === "/excel-upload-team/preview")
  .route.stack.at(-1).handle;
const addExcelUploader = adminRouter.stack
  .find(
    (layer) =>
      layer.route?.path === "/excel-upload-team/members" &&
      layer.route.methods.post,
  )
  .route.stack.at(-1).handle;

async function invoke(req, handler = listProperties) {
  const result = { status: 200 };
  await handler(
    req,
    {
      status(code) {
        result.status = code;
        return this;
      },
      json(body) {
        result.body = body;
      },
    },
    (error) => {
      result.error = error;
    },
  );
  return result;
}

test("batch approval reports invalid venue states as a conflict", async () => {
  const result = await invoke(
    {
      params: { batchId: "00000000-0000-4000-8000-000000000001" },
      client: {
        async rpc() {
          return {
            data: null,
            error: {
              code: "22023",
              message:
                "Every property in the batch must be pending or already approved",
            },
          };
        },
      },
    },
    approveVerificationBatch,
  );

  assert.equal(result.status, 409);
  assert.equal(
    result.body.error,
    "Every property in the batch must be pending or already approved",
  );
});

async function invokeMiddleware(req, middleware) {
  const result = { status: 200 };
  await middleware(
    req,
    {
      status(code) {
        result.status = code;
        return this;
      },
      json(body) {
        result.body = body;
      },
    },
    () => {
      result.next = true;
    },
  );
  return result;
}

test("Excel upload access is separate from the broader team role", async () => {
  const teamOnly = await invokeMiddleware(
    { user: { isAdmin: false, isTeam: true, isExcelUploader: false } },
    requireExcelUploadAccess,
  );
  assert.equal(teamOnly.status, 403);
  assert.equal(teamOnly.next, undefined);

  const uploader = await invokeMiddleware(
    { user: { isAdmin: false, isTeam: false, isExcelUploader: true } },
    requireExcelUploadAccess,
  );
  assert.equal(uploader.next, true);
});

test("Excel uploader preview requires an existing account and returns its details", async () => {
  let queries = 0;
  const invalid = await invoke(
    {
      user: { id: "00000000-0000-4000-8000-000000000001" },
      body: { email: "not-an-email" },
      client: {
        from() {
          queries += 1;
          throw new Error("Invalid email should not query accounts");
        },
      },
    },
    previewExcelUploader,
  );
  assert.equal(invalid.status, 400);
  assert.equal(queries, 0);

  const profile = {
    id: "00000000-0000-4000-8000-000000000002",
    full_name: "New Uploader",
    email: "uploader@example.test",
    mobile: "9111111111",
  };
  const result = await invoke(
    {
      user: { id: "00000000-0000-4000-8000-000000000001" },
      body: { email: "UPLOADER@EXAMPLE.TEST" },
      client: {
        from(table) {
          const query = {
            select() {
              return this;
            },
            ilike() {
              return this;
            },
            eq() {
              return this;
            },
            async in() {
              return { data: [], error: null };
            },
            async maybeSingle() {
              if (table === "profiles") return { data: profile, error: null };
              return { data: null, error: null };
            },
          };
          return query;
        },
      },
    },
    previewExcelUploader,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.body.can_grant, true);
  assert.equal(result.body.member.full_name, "New Uploader");
});

test("Excel upload membership grants are scoped to the requesting admin", async () => {
  const userId = "00000000-0000-4000-8000-000000000002";
  const adminId = "00000000-0000-4000-8000-000000000001";
  const profile = {
    id: userId,
    full_name: "New Uploader",
    email: "uploader@example.test",
    mobile: "9111111111",
  };
  let upserted;
  const result = await invoke(
    {
      user: { id: adminId },
      body: { user_id: userId },
      client: {
        from(table) {
          const query = {
            select() {
              return this;
            },
            eq() {
              return this;
            },
            async in() {
              return { data: [], error: null };
            },
            async maybeSingle() {
              if (table === "profiles") return { data: profile, error: null };
              return { data: null, error: null };
            },
            async upsert(values) {
              upserted = values;
              return { error: null };
            },
          };
          return query;
        },
      },
    },
    addExcelUploader,
  );
  assert.equal(result.status, 201);
  assert.equal(upserted.uploader_id, userId);
  assert.equal(upserted.owner_admin_id, adminId);
  assert.equal(upserted.added_by, adminId);
  assert.equal(upserted.active, true);
});

test("Excel upload membership cannot be granted to a broader Team-role account", async () => {
  const result = await invoke(
    {
      user: { id: "00000000-0000-4000-8000-000000000001" },
      body: { user_id: "00000000-0000-4000-8000-000000000002" },
      client: {
        from(table) {
          return {
            select() {
              return this;
            },
            eq() {
              return this;
            },
            async in() {
              return {
                data: table === "user_roles" ? [{ role: "team" }] : [],
                error: null,
              };
            },
            async maybeSingle() {
              return {
                data:
                  table === "profiles"
                    ? {
                        id: "00000000-0000-4000-8000-000000000002",
                        full_name: "Existing Team Member",
                        email: "team@example.test",
                      }
                    : null,
                error: null,
              };
            },
            async upsert() {
              throw new Error(
                "Team-role account must not be granted upload-only access",
              );
            },
          };
        },
      },
    },
    addExcelUploader,
  );
  assert.equal(result.status, 400);
  assert.match(result.body.error, /existing Team role/);
});

test("property codes sort numerically and use owner contacts saved per property", async () => {
  const calls = [];
  const req = {
    client: {
      from(table) {
        const call = { table };
        calls.push(call);
        const query = {
          select(columns) {
            call.columns = columns;
            return this;
          },
          order(column) {
            (call.orders ??= []).push(column);
            return this;
          },
          range(start, end) {
            call.range = [start, end];
            return this;
          },
          in(column, values) {
            call.filter = [column, values];
            return this;
          },
          then(resolve, reject) {
            const data =
              table === "venues"
                ? [
                    {
                      id: "venue-1",
                      owner_id: "same-owner",
                      property_code: "VL-512",
                    },
                    {
                      id: "venue-2",
                      owner_id: "same-owner",
                      property_code: "VL-506",
                    },
                    {
                      id: "venue-3",
                      owner_id: "same-owner",
                      property_code: "VL-510",
                    },
                  ]
                : table === "profiles"
                  ? [
                      {
                        id: "same-owner",
                        full_name: "Profile Owner",
                        mobile: "9111111111",
                        email: "profile@example.test",
                      },
                    ]
                  : [
                      {
                        venue_id: "venue-1",
                        contact_name: "Mohit Pandey",
                        contact_mobile: "9000000001",
                        contact_email: "one@example.test",
                      },
                      {
                        venue_id: "venue-2",
                        contact_name: "Mohit Office",
                        contact_mobile: "9000000002",
                        contact_email: "two@example.test",
                      },
                    ];
            return Promise.resolve({ data, error: null }).then(resolve, reject);
          },
        };
        return query;
      },
    },
  };

  const result = await invoke(req);
  assert.equal(result.error, undefined);
  assert.deepEqual(
    result.body.properties.map((property) => [
      property.property_code,
      property.owner_name,
      property.owner_mobile,
      property.owner_email,
    ]),
    [
      ["VL-506", "Mohit Office", "9000000002", "two@example.test"],
      ["VL-510", "Profile Owner", "9111111111", "profile@example.test"],
      ["VL-512", "Mohit Pandey", "9000000001", "one@example.test"],
    ],
  );
  assert.equal(calls[2].table, "venue_owner_contacts");
  assert.match(calls[2].columns, /contact_name/);
});

test("property codes paginate venue rows and batch owner/contact filters", async () => {
  const properties = Array.from({ length: 1001 }, (_, index) => ({
    id: `venue-${index}`,
    owner_id: `owner-${index}`,
    property_code: String(index),
    name: `Property ${index}`,
    city: "Pune",
    state: "Maharashtra",
    category: "venue",
    suitable_for: ["Venue Bookings"],
    status: "approved",
  }));
  const calls = [];
  const req = {
    client: {
      from(table) {
        const call = { table };
        calls.push(call);
        const query = {
          select(columns) {
            call.columns = columns;
            return this;
          },
          order(column) {
            (call.orders ??= []).push(column);
            return this;
          },
          range(start, end) {
            call.range = [start, end];
            return this;
          },
          in(column, values) {
            call.filter = [column, values];
            return this;
          },
          then(resolve, reject) {
            const data =
              table === "venues"
                ? properties.slice(call.range[0], call.range[1] + 1)
                : table === "profiles"
                  ? call.filter[1].map((id) => ({
                      id,
                      full_name: "Property Owner",
                      mobile: null,
                      email: null,
                    }))
                  : call.filter[1].map((venue_id) => ({
                      venue_id,
                      contact_name: null,
                      contact_mobile: null,
                      contact_email: null,
                    }));
            return Promise.resolve({ data, error: null }).then(resolve, reject);
          },
        };
        return query;
      },
    },
  };

  const result = await invoke(req);

  assert.equal(result.error, undefined);
  assert.equal(result.body.properties.length, 1001);
  assert.deepEqual(
    calls
      .filter((call) => call.table === "venues")
      .map((call) => call.range),
    [
      [0, 999],
      [1000, 1999],
    ],
  );
  assert.ok(
    calls
      .filter((call) => call.filter)
      .every((call) => call.filter[1].length <= 100),
  );
});

test("owner contact updates validate input and use the admin-only database function", async () => {
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      return {
        data: {
          venue_id: args.p_venue_id,
          contact_name: args.p_contact_name,
          contact_mobile: args.p_contact_mobile,
          contact_email: args.p_contact_email,
        },
        error: null,
      };
    },
  };
  const invalid = await invoke(
    {
      params: { venueId: "not-a-uuid" },
      body: {
        contact_name: "Venue Owner",
        contact_mobile: "9111111111",
        contact_email: "owner@example.test",
      },
      client,
    },
    updateOwnerContact,
  );
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);

  const venueId = "00000000-0000-4000-8000-000000000001";
  const result = await invoke(
    {
      params: { venueId },
      body: {
        contact_name: " Venue Owner ",
        contact_mobile: " 9111111111 ",
        contact_email: " OWNER@EXAMPLE.TEST ",
      },
      client,
    },
    updateOwnerContact,
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(calls, [
    {
      name: "admin_update_venue_owner_contact",
      args: {
        p_venue_id: venueId,
        p_contact_name: "Venue Owner",
        p_contact_mobile: "9111111111",
        p_contact_email: "owner@example.test",
      },
    },
  ]);
  assert.deepEqual(result.body.contact, {
    venue_id: venueId,
    contact_name: "Venue Owner",
    contact_mobile: "9111111111",
    contact_email: "owner@example.test",
  });
});

test("owner contact updates allow individual fields to be cleared or added", async () => {
  const calls = [];
  const venueId = "00000000-0000-4000-8000-000000000001";
  const result = await invoke(
    {
      params: { venueId },
      body: { contact_name: "", contact_email: "NEW@EXAMPLE.TEST" },
      client: {
        async rpc(name, args) {
          calls.push({ name, args });
          return {
            data: {
              venue_id: venueId,
              contact_name: null,
              contact_mobile: null,
              contact_email: "new@example.test",
            },
            error: null,
          };
        },
      },
    },
    updateOwnerContact,
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(calls, [
    {
      name: "admin_update_venue_owner_contact",
      args: {
        p_venue_id: venueId,
        p_contact_name: "",
        p_contact_mobile: "",
        p_contact_email: "new@example.test",
      },
    },
  ]);
  assert.equal(result.body.contact.contact_name, null);
  assert.equal(result.body.contact.contact_email, "new@example.test");
});

test("bulk venue imports enforce the row limit before creating listings", async () => {
  let rpcCalls = 0;
  const result = await invoke(
    {
      body: { rows: Array.from({ length: 1001 }, () => ({})) },
      client: {
        async rpc() {
          rpcCalls += 1;
          return { data: [], error: null };
        },
      },
    },
    importProperties,
  );
  assert.equal(result.status, 400);
  assert.equal(rpcCalls, 0);
});

test("bulk venue imports accept up to 1000 rows with bounded parallel creation", async () => {
  const validRow = {
    owner_contact_name: "Venue Owner",
    owner_contact_mobile: "9111111111",
    owner_contact_email: "owner@example.test",
    name: "Heritage House",
    city: "Pune",
    state: "Maharashtra",
    suitable_for: ["Venue Bookings"],
    category: "heritage",
    subcategory: ["Haveli"],
    address: "12 Heritage Road, Pune",
    amenities: [],
    booking_purposes: [],
    booking_restrictions: [],
  };
  const references = {
    venue_categories: [{ id: "category-1", slug: "heritage", kind: "venue" }],
    venue_subcategories: [{ category_id: "category-1", name: "Haveli" }],
    venue_locations: [
      { id: "state-1", kind: "state", name: "Maharashtra", state_id: null },
      { id: "city-1", kind: "city", name: "Pune", state_id: "state-1" },
    ],
    venue_amenities: [],
    venue_purposes: [],
  };
  let rpcCalls = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const result = await invoke(
    {
      body: { rows: Array.from({ length: 1000 }, () => ({ ...validRow })) },
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        isAdmin: true,
        excelUploadOwnerAdminId: null,
      },
      client: {
        from(table) {
          return {
            async select() {
              return { data: references[table], error: null };
            },
          };
        },
        async rpc(name, args) {
          if (name === "create_excel_import_batch") {
            return {
              data: "00000000-0000-4000-8000-000000000003",
              error: null,
            };
          }
          if (name === "finalize_excel_import_batch") {
            return {
              data: { status: "pending_approval" },
              error: null,
            };
          }
          rpcCalls += 1;
          assert.equal(name, "create_excel_import_venue");
          assert.equal(
            args.p_owner_admin_id,
            "00000000-0000-4000-8000-000000000001",
          );
          assert.equal(args.p_batch_id, "00000000-0000-4000-8000-000000000003");
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setImmediate(resolve));
          inFlight -= 1;
          return {
            data: [
              { id: `venue-${rpcCalls}`, property_code: `VL-${rpcCalls}` },
            ],
            error: null,
          };
        },
      },
    },
    importProperties,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.body.imported, 1000);
  assert.equal(result.body.batch_status, "pending_approval");
  assert.equal(result.body.results.length, 1000);
  assert.equal(rpcCalls, 1000);
  assert.equal(maxInFlight, 10);
});

test("bulk venue imports accept partial rows and create pending listings without photos", async () => {
  const calls = [];
  const references = {
    venue_categories: [{ id: "category-1", slug: "heritage", kind: "venue" }],
    venue_subcategories: [{ category_id: "category-1", name: "Haveli" }],
    venue_locations: [
      { id: "state-1", kind: "state", name: "Maharashtra", state_id: null },
      { id: "city-1", kind: "city", name: "Pune", state_id: "state-1" },
    ],
    venue_amenities: [{ name: "Parking" }],
    venue_purposes: [{ name: "Wedding" }],
  };
  const req = {
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      isAdmin: true,
      excelUploadOwnerAdminId: null,
    },
    body: {
      rows: [
        {
          owner_contact_name: "Venue Owner",
          owner_contact_mobile: "9111111111",
          owner_contact_email: " OWNER@EXAMPLE.TEST ",
          name: "Heritage House",
          city: "Pune",
          state: "Maharashtra",
          area: "Koregaon Park",
          pincode: "411001",
          suitable_for: ["Venue Bookings"],
          category: "heritage",
          subcategory: ["Haveli"],
          address: "12 Heritage Road, Pune",
          gst_number: "",
          description: "Historic venue",
          amenities: ["Parking"],
          booking_purposes: ["Wedding"],
          booking_restrictions: [],
        },
        { name: "Invalid row" },
        {
          owner_contact_name: "Venue Owner",
          owner_contact_mobile: "9111111111",
          owner_contact_email: "owner@example.test",
          name: "Unknown Category House",
          city: "Pune",
          state: "Maharashtra",
          suitable_for: ["Venue Bookings"],
          category: "unknown-category",
          subcategory: [],
          address: "12 Heritage Road, Pune",
          amenities: [],
          booking_purposes: [],
          booking_restrictions: [],
        },
      ],
    },
    client: {
      from(table) {
        return {
          async select() {
            return { data: references[table], error: null };
          },
        };
      },
      async rpc(name, args) {
        calls.push({ name, args });
        if (name === "create_excel_import_batch")
          return { data: "00000000-0000-4000-8000-000000000003", error: null };
        if (name === "finalize_excel_import_batch")
          return { data: { status: "incomplete" }, error: null };
        return {
          data: [{ id: "venue-1", property_code: "VL-0001" }],
          error: null,
        };
      },
    },
  };
  const result = await invoke(req, importProperties);
  assert.equal(result.error, undefined);
  assert.equal(result.body.imported, 3);
  assert.deepEqual(result.body.results, [
    { row: 2, success: true, venue_id: "venue-1", property_code: "VL-0001" },
    { row: 3, success: true, venue_id: "venue-1", property_code: "VL-0001" },
    { row: 4, success: true, venue_id: "venue-1", property_code: "VL-0001" },
  ]);
  assert.equal(result.body.batch_status, "incomplete");
  const importCall = calls.find(
    (call) => call.name === "create_excel_import_venue",
  );
  assert.ok(importCall);
  assert.equal(
    importCall.args.p_owner_admin_id,
    "00000000-0000-4000-8000-000000000001",
  );
  assert.equal(
    importCall.args.p_batch_id,
    "00000000-0000-4000-8000-000000000003",
  );
  assert.equal(importCall.args.p_venue.photos.length, 0);
  assert.equal(importCall.args.p_venue.status, undefined);
  assert.equal(importCall.args.p_contact_email, "owner@example.test");
  assert.equal(importCall.args.p_venue.owner_id, undefined);
  assert.equal(importCall.args.p_venue.gst_number, "");
  assert.equal(importCall.args.p_venue.film_category, "");
});

test("bulk venue imports fill database-required text fields with empty strings", async () => {
  const calls = [];
  const references = {
    venue_categories: [{ id: "category-1", slug: "heritage", kind: "venue" }],
    venue_subcategories: [],
    venue_locations: [
      { id: "state-1", kind: "state", name: "Maharashtra", state_id: null },
      { id: "city-1", kind: "city", name: "Pune", state_id: "state-1" },
    ],
    venue_amenities: [],
    venue_purposes: [],
  };
  const result = await invoke(
    {
      body: {
        rows: [
          {
            name: "Heritage House",
            city: "Pune",
            state: "Maharashtra",
            suitable_for: ["Venue Bookings"],
            category: "heritage",
            subcategory: [],
            address: "12 Heritage Road, Pune",
            amenities: [],
            booking_purposes: [],
            booking_restrictions: [],
          },
        ],
      },
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        isAdmin: true,
        excelUploadOwnerAdminId: null,
      },
      client: {
        from(table) {
          return {
            async select() {
              return { data: references[table], error: null };
            },
          };
        },
        async rpc(name, args) {
          calls.push({ name, args });
          if (name === "create_excel_import_batch")
            return {
              data: "00000000-0000-4000-8000-000000000003",
              error: null,
            };
          if (name === "finalize_excel_import_batch")
            return { data: { status: "pending_approval" }, error: null };
          return {
            data: [{ id: "venue-1", property_code: "VL-0001" }],
            error: null,
          };
        },
      },
    },
    importProperties,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.body.imported, 1);
  const importCall = calls.find(
    (call) => call.name === "create_excel_import_venue",
  );
  assert.ok(importCall);
  assert.equal(
    importCall.args.p_owner_admin_id,
    "00000000-0000-4000-8000-000000000001",
  );
  assert.equal(importCall.args.p_contact_name, null);
  assert.equal(importCall.args.p_contact_mobile, null);
  assert.equal(importCall.args.p_contact_email, null);
  assert.equal(importCall.args.p_venue.area, "");
  assert.equal(importCall.args.p_venue.pincode, "");
  assert.equal(importCall.args.p_venue.gst_number, "");
  assert.equal(importCall.args.p_venue.film_category, "");
});

test("Excel import accepts rows with every listing field omitted", async () => {
  let venuePayload;
  const result = await invoke(
    {
      body: { rows: [{}] },
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        isAdmin: true,
        excelUploadOwnerAdminId: null,
      },
      client: {
        async rpc(name, args) {
          if (name === "create_excel_import_batch")
            return {
              data: "00000000-0000-4000-8000-000000000003",
              error: null,
            };
          if (name === "finalize_excel_import_batch")
            return { data: { status: "pending_approval" }, error: null };
          venuePayload = args.p_venue;
          return {
            data: [{ id: "venue-1", property_code: "VL-0001" }],
            error: null,
          };
        },
      },
    },
    importProperties,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.body.imported, 1);
  assert.equal(venuePayload.name, "Details pending");
  assert.equal(venuePayload.category, "");
  assert.equal(venuePayload.city, "");
  assert.equal(venuePayload.suitable_for.length, 0);
});

test("bulk venue imports preserve database error messages for failed rows", async () => {
  const result = await invoke(
    {
      body: { rows: [{}] },
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        isAdmin: true,
        excelUploadOwnerAdminId: null,
      },
      client: {
        async rpc(name) {
          if (name === "create_excel_import_batch")
            return {
              data: "00000000-0000-4000-8000-000000000003",
              error: null,
            };
          if (name === "finalize_excel_import_batch")
            return { data: { status: "incomplete" }, error: null };
          return {
            data: null,
            error: {
              code: "23514",
              message:
                "new row violates check constraint venues_pincode_format",
            },
          };
        },
      },
    },
    importProperties,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.body.imported, 0);
  assert.equal(
    result.body.results[0].error,
    "new row violates check constraint venues_pincode_format",
  );
});

test("verification listing edits validate input and call the scoped database function", async () => {
  const calls = [];
  const batchId = "00000000-0000-4000-8000-000000000003";
  const venueId = "00000000-0000-4000-8000-000000000004";
  const listing = {
    name: "",
    category: "",
    film_category: "",
    city: "",
    state: "",
    area: "",
    pincode: "",
    address: "",
    gst_number: "",
    description: "",
    subcategory: [],
    film_subcategory: [],
    amenities: [],
    suitable_for: [],
    booking_purposes: [],
    booking_restrictions: [],
  };
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: { id: venueId }, error: null };
    },
  };
  const bad = await invoke(
    {
      params: { batchId, venueId },
      body: { ...listing, pincode: "bad" },
      client,
    },
    updateVerificationListing,
  );
  assert.equal(bad.status, 400);
  assert.equal(calls.length, 0);

  const result = await invoke(
    { params: { batchId, venueId }, body: listing, client },
    updateVerificationListing,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.body.listing.id, venueId);
  assert.equal(calls[0].name, "update_excel_verification_listing");
  assert.equal(calls[0].args.p_batch_id, batchId);
  assert.equal(calls[0].args.p_venue_id, venueId);
});

test("Excel-only uploaders import venues under the granting admin account", async () => {
  const ownerAdminId = "00000000-0000-4000-8000-000000000001";
  const calls = [];
  const references = {
    venue_categories: [{ id: "category-1", slug: "heritage", kind: "venue" }],
    venue_subcategories: [],
    venue_locations: [
      { id: "state-1", kind: "state", name: "Maharashtra", state_id: null },
      { id: "city-1", kind: "city", name: "Pune", state_id: "state-1" },
    ],
    venue_amenities: [],
    venue_purposes: [],
  };
  const result = await invoke(
    {
      user: {
        id: "00000000-0000-4000-8000-000000000002",
        isAdmin: false,
        isExcelUploader: true,
        excelUploadOwnerAdminId: ownerAdminId,
      },
      body: {
        rows: [
          {
            name: "Heritage House",
            city: "Pune",
            state: "Maharashtra",
            suitable_for: ["Venue Bookings"],
            category: "heritage",
            subcategory: [],
            address: "12 Heritage Road, Pune",
            amenities: [],
            booking_purposes: [],
            booking_restrictions: [],
          },
        ],
      },
      client: {
        from(table) {
          return {
            async select() {
              return { data: references[table], error: null };
            },
          };
        },
        async rpc(name, args) {
          calls.push({ name, args });
          if (name === "create_excel_import_batch")
            return {
              data: "00000000-0000-4000-8000-000000000003",
              error: null,
            };
          if (name === "finalize_excel_import_batch")
            return { data: { status: "pending_approval" }, error: null };
          return {
            data: [{ id: "venue-1", property_code: "VL-0001" }],
            error: null,
          };
        },
      },
    },
    importProperties,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.body.imported, 1);
  const importCall = calls.find(
    (call) => call.name === "create_excel_import_venue",
  );
  assert.ok(importCall);
  assert.equal(importCall.args.p_owner_admin_id, ownerAdminId);
  assert.equal(
    importCall.args.p_batch_id,
    "00000000-0000-4000-8000-000000000003",
  );
});

test("Excel upload import refuses to proceed without an assigned admin account", async () => {
  let rpcCalls = 0;
  const result = await invoke(
    {
      user: {
        id: "00000000-0000-4000-8000-000000000002",
        isAdmin: false,
        isExcelUploader: false,
        excelUploadOwnerAdminId: null,
      },
      body: { rows: [{}] },
      client: {
        async rpc() {
          rpcCalls += 1;
          return { data: [], error: null };
        },
      },
    },
    importProperties,
  );
  assert.equal(result.status, 403);
  assert.equal(rpcCalls, 0);
});

test("owner contact update SQL is admin-only and never changes account profiles", async () => {
  for (const filename of ["migration.sql", "verified_listing_payment.sql"]) {
    const sql = await readFile(
      new URL(`../../supabase/${filename}`, import.meta.url),
      "utf8",
    );
    const updateFunction = sql
      .split(
        "create or replace function public.admin_update_venue_owner_contact",
      )[1]
      .split("$$;")[0];
    assert.match(updateFunction, /public\.has_role\(auth\.uid\(\), 'admin'\)/);
    assert.match(updateFunction, /insert into public\.venue_owner_contacts/i);
    assert.match(updateFunction, /contact_name = excluded\.contact_name/i);
    assert.match(sql, /alter column contact_name drop not null/i);
    assert.match(sql, /alter column contact_mobile drop not null/i);
    assert.match(sql, /alter column contact_email drop not null/i);
    assert.doesNotMatch(updateFunction, /update public\.profiles/i);
    assert.match(
      sql,
      /grant execute on function public\.admin_update_venue_owner_contact\(uuid, text, text, text\)\s+to authenticated/,
    );
  }
});

test("bulk venue creation stores property records even when all contact details are missing", async () => {
  for (const file of [
    "../../supabase/migration.sql",
    "../../supabase/verified_listing_payment.sql",
  ]) {
    const sql = await readFile(new URL(file, import.meta.url), "utf8");
    const creationFunction = sql
      .split(
        "create or replace function public.create_venue_with_owner_contact",
      )[1]
      .split("$$;")[0];
    assert.match(creationFunction, /insert into public\.venue_owner_contacts/i);
    assert.match(
      creationFunction,
      /v_contact_name,\s*v_contact_mobile,\s*v_contact_email/i,
    );
    assert.doesNotMatch(
      creationFunction,
      /if nullif\(trim\(coalesce\(p_contact_name/,
    );
  }
});

test("ownership transfers keep the property contact accessible to its new owner", async () => {
  const sql = await readFile(
    new URL("../../supabase/venue_owner_transfers.sql", import.meta.url),
    "utf8",
  );
  assert.match(
    sql,
    /update public\.venue_owner_contacts\s+set owner_id = v_new_owner_id, updated_at = now\(\)\s+where venue_id = v_venue\.id/i,
  );
});

test("paid listing verification copies per-property owner details from the saved draft", async () => {
  const sql = await readFile(
    new URL("../../supabase/verified_listing_payment.sql", import.meta.url),
    "utf8",
  );
  const verification = sql
    .split("create or replace function public.verify_payment")[1]
    .split("$$;")[0];
  assert.match(sql, /create table if not exists public\.venue_owner_contacts/);
  assert.match(verification, /insert into public\.venue_owner_contacts/);
  assert.match(verification, /v_payload->>'owner_contact_name'/);
  assert.match(verification, /v_payload->>'owner_contact_mobile'/);
  assert.match(verification, /v_payload->>'owner_contact_email'/);
});

test("direct venue creation stores venue and private contacts in one database function", async () => {
  for (const file of [
    "../../supabase/migration.sql",
    "../../supabase/verified_listing_payment.sql",
  ]) {
    const sql = await readFile(new URL(file, import.meta.url), "utf8");
    const creationFunction = sql
      .split(
        "create or replace function public.create_venue_with_owner_contact",
      )[1]
      .split("$$;")[0];
    assert.match(creationFunction, /security invoker/i);
    assert.match(creationFunction, /insert into public\.venues/i);
    assert.match(creationFunction, /insert into public\.venue_owner_contacts/i);
  }
});

test("Excel upload team SQL limits access and records every imported venue", async () => {
  const sql = await readFile(
    new URL("../../supabase/excel_upload_team.sql", import.meta.url),
    "utf8",
  );
  const importFunction = sql
    .split("create or replace function public.create_excel_import_venue")[1]
    .split("$$;")[0];
  assert.match(
    sql,
    /alter table public\.excel_upload_memberships enable row level security/i,
  );
  assert.match(sql, /uploader_id = auth\.uid\(\)/i);
  assert.match(sql, /public\.has_role\(auth\.uid\(\), 'admin'\)/i);
  assert.match(importFunction, /membership\.active/i);
  assert.match(importFunction, /owner_id, status/i);
  assert.match(
    importFunction,
    /excel_venue_imports \(\s*batch_id, venue_id, owner_admin_id, uploader_id,/i,
  );
  assert.match(importFunction, /uploader_name, uploader_email/i);
  assert.match(
    importFunction,
    /v_venue\.property_code, v_venue\.name, v_venue\.city, v_venue\.state/i,
  );
  assert.match(importFunction, /attribute\.attname = any \(array\[/i);
  assert.match(
    sql,
    /grant execute on function public\.create_excel_import_venue\(uuid, uuid, jsonb, text, text, text\)\s+to authenticated/i,
  );
  assert.match(
    sql,
    /create or replace function public\.get_excel_upload_activity/i,
  );
  assert.match(
    sql,
    /create table if not exists public\.excel_venue_import_batches/i,
  );
  assert.match(
    sql,
    /create or replace function public\.approve_excel_import_batch/i,
  );
  const approvalFunction = sql
    .split("create or replace function public.approve_excel_import_batch")[1]
    .split("$$;")[0];
  assert.match(approvalFunction, /'pending', 'approved'/i);
  assert.match(approvalFunction, /duplicate_venue_ids as/i);
  assert.match(approvalFunction, /address_key/i);
  assert.match(approvalFunction, /delete from public\.audit_log/i);
  assert.match(approvalFunction, /delete from public\.excel_verification_contact_edits/i);
  assert.match(approvalFunction, /delete from public\.excel_venue_imports/i);
  assert.match(approvalFunction, /delete from public\.venues/i);
  assert.match(approvalFunction, /earlier\.created_at, earlier\.property_code/i);
  assert.match(approvalFunction, /imported_rows = v_remaining_count/i);
  assert.doesNotMatch(approvalFunction, /approval blocked/i);
  assert.match(
    sql,
    /create or replace function public\.cleanup_expired_incomplete_excel_batches/i,
  );
  const cleanupFunction = sql
    .split("create or replace function public.cleanup_expired_incomplete_excel_batches")[1]
    .split("$$;")[0];
  assert.match(cleanupFunction, /status in \('processing', 'incomplete'\)/i);
  assert.match(cleanupFunction, /interval '7 days'/i);
  assert.doesNotMatch(cleanupFunction, /delete from public\.venues/i);
  assert.match(
    sql,
    /cron\.schedule\([\s\S]*'15 3 \* \* \*'[\s\S]*cleanup_expired_incomplete_excel_batches/i,
  );
  assert.match(
    sql,
    /create or replace function public\.assign_excel_batch_verifier/i,
  );
  assert.match(sql, /assignment\.active/i);
  assert.match(
    sql,
    /create or replace function public\.update_excel_verification_contact/i,
  );
  assert.match(sql, /excel_verification_contact_edits/i);
  assert.match(
    sql,
    /alter table public\.excel_verification_contact_edits\s+alter column batch_id drop not null/i,
  );
  assert.match(
    sql,
    /foreign key \(batch_id\)\s+references public\.excel_venue_import_batches\(id\)\s+on delete set null/i,
  );
  assert.match(
    sql,
    /property_code text not null default ''[\s\S]*venue_name text not null default ''/i,
  );
  assert.match(
    sql,
    /create table if not exists public\.excel_verification_contact_edits \([\s\S]*?venue_id uuid references public\.venues\(id\) on delete set null/i,
  );
  assert.match(
    sql,
    /insert into public\.excel_verification_contact_edits \(\s*batch_id, venue_id, property_code, venue_name/i,
  );
  const listingUpdate = sql
    .split(
      "create or replace function public.update_excel_verification_listing",
    )[1]
    .split("$$;")[0];
  assert.match(
    sql,
    /drop function if exists public\.get_excel_verification_batch_properties\(uuid\)/i,
  );
  assert.match(
    sql,
    /create or replace function public\.update_excel_verification_listing/i,
  );
  assert.match(listingUpdate, /assignment\.active/i);
  assert.match(
    listingUpdate,
    /v_batch\.status not in \('pending_approval', 'approved'\)/i,
  );
  assert.match(listingUpdate, /venue\.owner_id = v_batch\.owner_admin_id/i);
  assert.match(
    importFunction,
    /length\(coalesce\(p_venue ->> 'address', ''\)\) > 240/i,
  );
  assert.match(
    sql,
    /from public\.excel_venue_import_batches\s+where id = p_batch_id\s+for update/i,
  );
  assert.match(importFunction, /batch\.status = 'processing'\s+for share/i);
  assert.match(
    sql,
    /where id = p_batch_id and owner_admin_id = auth\.uid\(\)\s+for update;\s+if not found or v_batch\.status not in \('pending_approval', 'approved'\)/i,
  );
  assert.match(
    sql,
    /if v_batch\.status not in \('pending_approval', 'approved'\) then\s+raise exception 'Contact editing is available only for complete batches'/i,
  );
});
