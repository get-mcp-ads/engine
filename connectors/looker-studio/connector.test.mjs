import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { test } from "node:test";
const source = readFileSync(new URL("./Code.js", import.meta.url), "utf8");
function setup(snapshot, pages = []) {
  const properties = new Map([["data_api_key", "gma_live_" + "a".repeat(43)]]),
    calls = [];
  function fields() {
    const list = [];
    const f = {
      newMetric: make,
      newDimension: make,
      build: () => list,
      forIds: (names) => ({
        build: () => list.filter((x) => names.includes(x.name)),
      }),
    };
    function make() {
      const value = {};
      list.push(value);
      return {
        setId(id) {
          value.name = id;
          return this;
        },
        setName() {
          return this;
        },
        setType(type) {
          value.type = type;
          return this;
        },
        setAggregation() {
          return this;
        },
      };
    }
    return f;
  }
  const context = {
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (k) => properties.get(k),
        setProperty: (k, v) => properties.set(k, v),
        deleteProperty: (k) => properties.delete(k),
      }),
    },
    DataStudioApp: {
      createCommunityConnector: () => ({
        getFields: fields,
        FieldType: {
          YEAR_MONTH_DAY: "date",
          NUMBER: "number",
          BOOLEAN: "boolean",
          TEXT: "text",
        },
        AggregationType: { SUM: "SUM", NONE: "NONE" },
        newUserError() {
          return {
            setText(text) {
              this.text = text;
              return this;
            },
            throwException() {
              throw new Error(this.text);
            },
          };
        },
      }),
    },
    UrlFetchApp: {
      fetch(url, options) {
        calls.push({ url, options });
        const body = url.endsWith("/latest") ? snapshot : pages.shift();
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify(body),
        };
      },
    },
  };
  runInNewContext(source, context);
  return { context, calls, properties };
}
const config = {
  configParams: { sync_id: "12345678-1234-1234-1234-123456789012" },
  fields: [{ name: "date" }, { name: "spend" }],
};
const snapshot = {
  export_id: "export",
  row_count: 2,
  columns: [
    { name: "date", type: "date" },
    { name: "spend", type: "number" },
  ],
};
test("paginates one immutable snapshot, preserves numeric zero, formats dates, keeps key out of URLs", () => {
  const { context, calls } = setup(snapshot, [
    { rows: [{ date: "2026-09-01", spend: 0 }], next_cursor: "next" },
    { rows: [{ date: "2026-09-02", spend: 1.25 }], next_cursor: null },
  ]);
  const result = context.getData(config);
  assert.deepEqual(JSON.parse(JSON.stringify(result.rows)), [
    { values: ["20260901", 0] },
    { values: ["20260902", 1.25] },
  ]);
  assert.equal(calls.length, 3);
  assert.ok(
    calls.every(
      (c) =>
        !c.url.includes("gma_") &&
        c.options.headers.Authorization.startsWith("Bearer gma_"),
    ),
  );
});
test("never silently truncates a large report or a missing result page", () => {
  assert.throws(
    () => setup({ ...snapshot, row_count: 20001 }).context.getData(config),
    /exceeds 20,000/,
  );
  assert.throws(
    () =>
      setup(snapshot, [{ rows: [], next_cursor: null }]).context.getData(
        config,
      ),
    /complete snapshot/,
  );
});
test("permits explicit semantic sampling and rejects stale fields", () => {
  const { context, calls } = setup({ ...snapshot, row_count: 50000 }, [
    { rows: [{ date: "2026-09-01", spend: 5 }], next_cursor: "more" },
  ]);
  assert.equal(
    context.getData({ ...config, scriptParams: { sampleExtraction: true } })
      .rows.length,
    1,
  );
  assert.equal(calls.length, 2);
  assert.throws(
    () =>
      setup(snapshot).context.getData({
        ...config,
        fields: [{ name: "removed" }],
      }),
    /schema changed/,
  );
});
test("disconnect removes the user credential", () => {
  const { context, properties } = setup(snapshot);
  context.resetAuth();
  assert.equal(properties.size, 0);
});
