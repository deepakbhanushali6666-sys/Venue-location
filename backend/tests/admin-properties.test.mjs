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
