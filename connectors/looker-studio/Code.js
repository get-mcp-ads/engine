var API_BASE = "https://api.example.com/v1/";
var MAX_ROWS = 20000;
function connector() {
  return DataStudioApp.createCommunityConnector();
}
function getAuthType() {
  return connector()
    .newAuthTypeResponse()
    .setAuthType(connector().AuthType.KEY)
    .build();
}
function credentials() {
  return PropertiesService.getUserProperties();
}
function resetAuth() {
  credentials().deleteProperty("data_api_key");
}
function setCredentials(request) {
  var key = String(request.key || "").trim();
  if (!/^gma_(live|test)_[A-Za-z0-9_-]{43}$/.test(key))
    return { errorCode: "INVALID_CREDENTIALS" };
  credentials().setProperty("data_api_key", key);
  if (!isAuthValid()) {
    resetAuth();
    return { errorCode: "INVALID_CREDENTIALS" };
  }
  return { errorCode: "NONE" };
}
function isAuthValid() {
  try {
    callApi("syncs");
    return true;
  } catch (error) {
    return false;
  }
}
function isAdminUser() {
  return false;
}
function userError(message) {
  connector().newUserError().setText(message).throwException();
}
function callApi(path) {
  var key = credentials().getProperty("data_api_key");
  if (!key)
    return userError(
      "Connect a Get MCP Ads API key with syncs:read and exports:read permissions.",
    );
  var response = UrlFetchApp.fetch(API_BASE + path, {
    headers: { Authorization: "Bearer " + key },
    muteHttpExceptions: true,
    followRedirects: false,
  });
  var value;
  try {
    value = JSON.parse(response.getContentText());
  } catch (error) {
    return userError(
      "Get MCP Ads returned an unavailable response. Try again later.",
    );
  }
  if (response.getResponseCode() !== 200)
    return userError(
      (value.error && value.error.message) ||
        "This API key cannot access the requested report.",
    );
  return value;
}
function getConfig() {
  var config = connector().getConfig();
  config
    .newInfo()
    .setId("instructions")
    .setText(
      "Choose a completed synchronization. This connector reads its latest complete snapshot (up to 20,000 rows). Schedule refreshes in Get MCP Ads. For larger reports, use our BigQuery destination with Google’s native BigQuery connector.",
    );
  var syncs = callApi("syncs").syncs;
  var selector = config
    .newSelectSingle()
    .setId("sync_id")
    .setName("Synchronization");
  syncs.forEach(function (sync) {
    selector.addOption(
      config.newOptionBuilder().setLabel(sync.name).setValue(sync.id),
    );
  });
  config.setDateRangeRequired(false);
  return config.build();
}
function latest(request) {
  var id = request.configParams && request.configParams.sync_id;
  if (!/^[0-9a-f-]{36}$/i.test(id || ""))
    return userError(
      "Select a synchronization in the connector configuration.",
    );
  return callApi("syncs/" + id + "/latest");
}
function schemaFor(columns) {
  var cc = connector(),
    fields = cc.getFields(),
    types = cc.FieldType;
  var additive = [
    "spend",
    "impressions",
    "clicks",
    "conversions",
    "conversion_value",
    "sessions",
    "revenue",
    "event_count",
  ];
  columns.forEach(function (column) {
    var field =
      column.type === "number" ? fields.newMetric() : fields.newDimension();
    field.setId(column.name).setName(column.name.replace(/_/g, " "));
    field.setType(
      column.type === "date"
        ? types.YEAR_MONTH_DAY
        : column.type === "number"
          ? types.NUMBER
          : column.type === "boolean"
            ? types.BOOLEAN
            : types.TEXT,
    );
    if (column.type === "number")
      field.setAggregation(
        additive.indexOf(column.name) >= 0
          ? cc.AggregationType.SUM
          : cc.AggregationType.NONE,
      );
  });
  return fields;
}
function getSchema(request) {
  return { schema: schemaFor(latest(request).columns).build() };
}
function getData(request) {
  var snapshot = latest(request),
    sample = Boolean(
      request.scriptParams && request.scriptParams.sampleExtraction,
    );
  if (!sample && snapshot.row_count > MAX_ROWS)
    return userError(
      "This snapshot exceeds 20,000 rows. Deliver it to BigQuery and use the native BigQuery connector. No partial data was returned.",
    );
  var names = request.fields.map(function (field) {
    return field.name;
  });
  if (
    names.some(function (name) {
      return !snapshot.columns.some(function (column) {
        return column.name === name;
      });
    })
  )
    return userError(
      "The report schema changed. Reconnect the data source to refresh its fields.",
    );
  var fields = schemaFor(snapshot.columns).forIds(names),
    rows = [],
    cursor = null;
  do {
    var page = callApi(
      "exports/" +
        snapshot.export_id +
        "/rows?limit=" +
        (sample ? "100" : "1000") +
        (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
    );
    page.rows.forEach(function (row) {
      rows.push({
        values: names.map(function (name) {
          var column = snapshot.columns.filter(function (c) {
            return c.name === name;
          })[0];
          var value = row[name];
          return value === undefined || value === null
            ? null
            : column && column.type === "date"
              ? String(value).replace(/-/g, "")
              : value;
        }),
      });
    });
    cursor = page.next_cursor;
    if (!sample && rows.length > MAX_ROWS)
      return userError(
        "This snapshot exceeds the connector row limit. Use BigQuery.",
      );
  } while (cursor && !sample);
  if (!sample && rows.length !== snapshot.row_count)
    return userError(
      "The complete snapshot is no longer available. Refresh the synchronization and retry.",
    );
  return { schema: fields.build(), rows: rows };
}
