import assert from "node:assert/strict";
import { test } from "node:test";
import { leadsRouter } from "../dist/routes/leads.routes.js";

const listLeads = leadsRouter.stack
  .find((layer) => layer.route?.path === "/" && layer.route.methods.get)
  .route.stack.at(-1).handle;

test("owner lead query filters by venue join instead of a large venue-id list", async () => {
  const lead = { id: "lead-1", venue_id: "venue-1" };
  const calls = [];
  const client = {
    from(table) {
      calls.push({ operation: "from", table });
      return {
        select(columns) {
          calls.push({ operation: "select", table, columns });
          return this;
        },
        eq(column, value) {
          calls.push({ operation: "eq", table, column, value });
          return this;
        },
        order(column, options) {
          calls.push({ operation: "order", table, column, options });
          return this;
        },
        then(resolve, reject) {
          return Promise.resolve({ data: [lead], error: null }).then(resolve, reject);
        },
      };
    },
    rpc(name, args) {
      calls.push({ operation: "rpc", name, args });
      return Promise.resolve({
        data: [{ lead_id: lead.id, mobile: "12******90", email: "a***@example.com", unlocked: false }],
        error: null,
      });
    },
  };
  const result = {};

  await listLeads(
    { user: { id: "owner-1" }, client },
    {
      json(body) {
        result.body = body;
      },
    },
    (error) => {
      result.error = error;
    },
  );

  assert.equal(result.error, undefined);
  assert.deepEqual(
    calls.find((call) => call.operation === "select"),
    {
      operation: "select",
      table: "leads",
      columns:
        "id, lead_code, property_code, venue_id, venue_name, customer_name, purpose, event_date, budget, guest_count, message, status, created_at, updated_at, venues!inner()",
    },
  );
  assert.ok(calls.some(
    (call) =>
      call.operation === "eq" &&
      call.table === "leads" &&
      call.column === "venues.owner_id" &&
      call.value === "owner-1",
  ));
  assert.equal(calls.some((call) => call.operation === "from" && call.table === "venues"), false);
  assert.equal(calls.some((call) => call.operation === "in"), false);
  assert.equal(result.body.leads[0].contact_unlocked, false);
});
