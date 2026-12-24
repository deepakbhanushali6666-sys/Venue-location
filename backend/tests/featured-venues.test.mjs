import assert from "node:assert/strict";
import { test } from "node:test";
import { venuesRouter } from "../dist/routes/venues.routes.js";
import { supabasePublic } from "../dist/lib/supabasePublic.js";

const listFeaturedVenues = venuesRouter.stack
  .find((layer) => layer.route?.path === "/featured" && layer.route.methods.get)
  .route.stack.at(-1).handle;

test("public featured endpoint returns approved featured venues", async () => {
  const original = supabasePublic.from;
  const query = { filters: [], ordering: [] };
  const rows = [{ id: "venue-1", status: "approved", featured: true }];
  supabasePublic.from = (table) => ({
    select() {
      query.table = table;
      return this;
    },
    eq(column, value) {
      query.filters.push([column, value]);
      return this;
    },
    order(column, options) {
      query.ordering.push([column, options]);
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  });

  try {
    let response;
    let error;
    await listFeaturedVenues({}, { json(body) { response = body; } }, (err) => { error = err; });

    assert.equal(error, undefined);
    assert.equal(query.table, "venues");
    assert.deepEqual(query.filters, [
      ["status", "approved"],
      ["featured", true],
    ]);
    assert.deepEqual(response, { venues: rows });
  } finally {
    supabasePublic.from = original;
  }
});
