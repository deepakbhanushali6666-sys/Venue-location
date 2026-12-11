import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { adminRouter } from "../dist/routes/admin.routes.js";

const propertiesRoute = adminRouter.stack
  .find((layer) => layer.route?.path === "/properties")
  .route;
const listProperties = propertiesRoute.stack.at(-1).handle;
const updateOwnerContact = adminRouter.stack
  .find((layer) => layer.route?.path === "/properties/:venueId/owner-contact")
  .route.stack.at(-1).handle;
const importProperties = adminRouter.stack
  .find((layer) => layer.route?.path === "/properties/import")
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

test("property codes use owner contacts saved on each property", async () => {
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
                      property_code: "001",
                    },
                    {
                      id: "venue-2",
                      owner_id: "same-owner",
                      property_code: "002",
                    },
                    {
                      id: "venue-3",
                      owner_id: "same-owner",
                      property_code: "003",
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
      ["001", "Mohit Pandey", "9000000001", "one@example.test"],
      ["002", "Mohit Office", "9000000002", "two@example.test"],
      ["003", "Profile Owner", "9111111111", "profile@example.test"],
    ],
  );
  assert.equal(calls[2].table, "venue_owner_contacts");
  assert.match(calls[2].columns, /contact_name/);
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
  const invalid = await invoke({
    params: { venueId: "not-a-uuid" },
    body: {
      contact_name: "Venue Owner",
      contact_mobile: "9111111111",
      contact_email: "owner@example.test",
    },
    client,
  }, updateOwnerContact);
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);

  const venueId = "00000000-0000-4000-8000-000000000001";
  const result = await invoke({
    params: { venueId },
    body: {
      contact_name: " Venue Owner ",
      contact_mobile: " 9111111111 ",
      contact_email: " OWNER@EXAMPLE.TEST ",
    },
    client,
  }, updateOwnerContact);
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
      client: {
        from(table) {
          return {
            async select() {
              return { data: references[table], error: null };
            },
          };
        },
        async rpc() {
          rpcCalls += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setImmediate(resolve));
          inFlight -= 1;
          return { data: [{ id: `venue-${rpcCalls}`, property_code: `VL-${rpcCalls}` }], error: null };
        },
      },
    },
    importProperties,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.body.imported, 1000);
  assert.equal(result.body.results.length, 1000);
  assert.equal(rpcCalls, 1000);
  assert.equal(maxInFlight, 10);
});

test("bulk venue imports validate each row and create pending listings without photos", async () => {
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
        return {
          data: [{ id: "venue-1", property_code: "VL-0001" }],
          error: null,
        };
      },
    },
  };
  const result = await invoke(req, importProperties);
  assert.equal(result.error, undefined);
  assert.equal(result.body.imported, 1);
  assert.deepEqual(result.body.results, [
    { row: 2, success: true, venue_id: "venue-1", property_code: "VL-0001" },
    { row: 3, success: false, error: "Row data is invalid or incomplete" },
    { row: 4, success: false, error: "Category does not match the selected listing purpose" },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "create_venue_with_owner_contact");
  assert.equal(calls[0].args.p_venue.photos.length, 0);
  assert.equal(calls[0].args.p_venue.status, undefined);
  assert.equal(calls[0].args.p_contact_email, "owner@example.test");
  assert.equal(calls[0].args.p_venue.owner_id, undefined);
});

test("owner contact update SQL is admin-only and never changes account profiles", async () => {
  for (const filename of ["migration.sql", "verified_listing_payment.sql"]) {
    const sql = await readFile(new URL(`../../supabase/${filename}`, import.meta.url), "utf8");
    const updateFunction = sql
      .split("create or replace function public.admin_update_venue_owner_contact")[1]
      .split("$$;")[0];
    assert.match(updateFunction, /public\.has_role\(auth\.uid\(\), 'admin'\)/);
    assert.match(updateFunction, /insert into public\.venue_owner_contacts/i);
    assert.doesNotMatch(updateFunction, /update public\.profiles/i);
    assert.match(
      sql,
      /grant execute on function public\.admin_update_venue_owner_contact\(uuid, text, text, text\)\s+to authenticated/,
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
  const sql = await readFile(new URL("../../supabase/verified_listing_payment.sql", import.meta.url), "utf8");
  const verification = sql.split("create or replace function public.verify_payment")[1].split("$$;")[0];
  assert.match(sql, /create table if not exists public\.venue_owner_contacts/);
  assert.match(verification, /insert into public\.venue_owner_contacts/);
  assert.match(verification, /v_payload->>'owner_contact_name'/);
  assert.match(verification, /v_payload->>'owner_contact_mobile'/);
  assert.match(verification, /v_payload->>'owner_contact_email'/);
});

test("direct venue creation stores venue and private contacts in one database function", async () => {
  for (const file of ["../../supabase/migration.sql", "../../supabase/verified_listing_payment.sql"]) {
    const sql = await readFile(new URL(file, import.meta.url), "utf8");
    const creationFunction = sql
      .split("create or replace function public.create_venue_with_owner_contact")[1]
      .split("$$;")[0];
    assert.match(creationFunction, /security invoker/i);
    assert.match(creationFunction, /insert into public\.venues/i);
    assert.match(creationFunction, /insert into public\.venue_owner_contacts/i);
  }
});
