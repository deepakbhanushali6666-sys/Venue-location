import assert from "node:assert/strict";
import { test } from "node:test";
import { venuesRouter } from "../dist/routes/venues.routes.js";
import { supabasePublic } from "../dist/lib/supabasePublic.js";

const listFeaturedVenues = venuesRouter.stack
  .find((layer) => layer.route?.path === "/featured" && layer.route.methods.get)
  .route.stack.at(-1).handle;
const listPublicVenues = venuesRouter.stack
  .find((layer) => layer.route?.path === "/" && layer.route.methods.get)
  .route.stack.at(-1).handle;
const setPricingVisibility = venuesRouter.stack
  .find((layer) => layer.route?.path === "/:id/pricing-visibility" && layer.route.methods.patch)
  .route.stack.at(-1).handle;

test("public venue list fetches later pages so featured listings are not truncated", async () => {
  const original = supabasePublic.from;
  const ranges = [];
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({
    id: `venue-${index}`,
    featured: false,
  }));
  firstPage[0] = {
    id: "hidden-price",
    featured: false,
    starting_price: 5000,
    show_pricing: false,
  };
  const featuredVenue = { id: "older-featured", status: "approved", featured: true };

  supabasePublic.from = () => {
    let from = 0;
    return {
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      range(start, end) {
        from = start;
        ranges.push([start, end]);
        return this;
      },
      then(resolve, reject) {
        const data = from === 0 ? firstPage : [featuredVenue];
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
  };

  try {
    let response;
    let error;
    await listPublicVenues(
      { query: {} },
      { json(body) { response = body; } },
      (err) => { error = err; },
    );

    assert.equal(error, undefined);
    assert.deepEqual(ranges, [[0, 999], [1000, 1999]]);
    assert.equal(response.venues.length, 1001);
    assert.equal(response.venues.at(-1), featuredVenue);
    assert.equal(response.venues[0].starting_price, 0);
  } finally {
    supabasePublic.from = original;
  }
});

test("public featured endpoint returns approved featured venues", async () => {
  const original = supabasePublic.from;
  const query = { filters: [], ordering: [] };
  const rows = [
    {
      id: "venue-1",
      status: "approved",
      featured: true,
      starting_price: 4200,
      show_pricing: false,
    },
    {
      id: "venue-2",
      status: "approved",
      featured: true,
      starting_price: 7200,
      show_pricing: true,
    },
  ];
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
    assert.deepEqual(
      response.venues.map((venue) => venue.starting_price),
      [0, 7200],
    );
  } finally {
    supabasePublic.from = original;
  }
});

test("admin can toggle pricing visibility for a venue", async () => {
  const updates = [];
  const result = { status: 200 };
  await setPricingVisibility(
    {
      params: { id: "venue-1" },
      body: { show_pricing: false },
      client: {
        from(table) {
          assert.equal(table, "venues");
          return {
            update(values) {
              updates.push(values);
              return this;
            },
            eq(column, value) {
              updates.push([column, value]);
              return this;
            },
            select(columns) {
              assert.equal(columns, "id, show_pricing");
              return this;
            },
            async single() {
              return { data: { id: "venue-1", show_pricing: false }, error: null };
            },
          };
        },
      },
    },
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
  assert.deepEqual(updates, [{ show_pricing: false }, ["id", "venue-1"]]);
  assert.deepEqual(result.body, {
    venue: { id: "venue-1", show_pricing: false },
  });
});
