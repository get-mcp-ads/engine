import {
  DataError,
  type Principal,
  type ReportResult,
  type Sql,
} from "@get-mcp-ads/data";
import { googleAccessToken, googleRequest } from "@get-mcp-ads/data/google";
import { csvHeader, csvRows } from "@get-mcp-ads/data/format";
import {
  jobPrincipal,
  type Destination,
  type Job,
} from "@get-mcp-ads/data/store";
import type { Env, Manifest } from "./types";

const encode = encodeURIComponent;
async function checkpoint(sql: Sql, job: Job): Promise<void> {
  await jobPrincipal(sql, job);
  const rows =
    await sql`UPDATE data_jobs SET lease_until=now()+interval '10 minutes' WHERE org_id=${job.org_id} AND id=${job.id} AND state='running' AND lease_token=${job.lease_token} RETURNING id`;
  if (!rows.length)
    throw new DataError(
      "JOB_CANCELLED",
      "Delivery was cancelled before publication.",
      409,
    );
}
async function saveProgress(
  sql: Sql,
  job: Job,
  progress: NonNullable<Job["delivery_checkpoint"]>,
) {
  const rows =
    await sql`UPDATE data_jobs SET delivery_checkpoint=${JSON.stringify(progress)}::jsonb WHERE org_id=${job.org_id} AND id=${job.id} AND state='running' AND lease_token=${job.lease_token} RETURNING id`;
  if (!rows.length)
    throw new DataError("JOB_CANCELLED", "Delivery was cancelled.", 409);
  job.delivery_checkpoint = progress;
}
function continueDelivery() {
  throw new DataError(
    "DELIVERY_CONTINUE",
    "Delivery is continuing from its saved checkpoint.",
    503,
    1,
  );
}
async function chunk(env: Env, key: string): Promise<ReportResult> {
  const object = await env.DATA_RESULTS.get(key);
  if (!object)
    throw new DataError(
      "RESULT_EXPIRED",
      "An extraction segment is unavailable.",
      410,
    );
  return object.json<ReportResult>();
}
export async function testDestination(
  sql: Sql,
  env: Env,
  p: Principal,
  destination: Destination,
) {
  const token = await googleAccessToken(
      sql,
      env,
      p,
      destination.google_connection_id,
    ),
    config = destination.config;
  if (config.type === "google_sheets") {
    const file = await googleRequest(
      token,
      "drive",
      `/drive/v3/files/${encode(config.spreadsheet_id)}?fields=id,name,capabilities(canEdit)`,
    );
    if (!file.capabilities?.canEdit)
      throw new DataError(
        "GOOGLE_WRITE_ACCESS_REQUIRED",
        "Google has not granted edit access to this spreadsheet.",
        403,
      );
    const book = await googleRequest(
      token,
      "sheets",
      `/v4/spreadsheets/${encode(config.spreadsheet_id)}?fields=spreadsheetId,properties(title),sheets(properties)`,
    );
    return {
      name: book.properties.title,
      sheet_exists:
        book.sheets?.some(
          (s: any) => s.properties.title === config.sheet_name,
        ) ?? false,
    };
  }
  if (config.type === "bigquery") {
    const dataset = await googleRequest(
      token,
      "bigquery",
      `/bigquery/v2/projects/${encode(config.project_id)}/datasets/${encode(config.dataset)}`,
    );
    if (dataset.location?.toLowerCase() !== config.location.toLowerCase())
      throw new DataError(
        "BIGQUERY_REGION_MISMATCH",
        "The selected region does not match the dataset.",
        422,
      );
    const probe = "__gma_verify_" + crypto.randomUUID().replaceAll("-", "");
    await googleRequest(
      token,
      "bigquery",
      `/bigquery/v2/projects/${config.project_id}/datasets/${config.dataset}/tables`,
      {
        method: "POST",
        body: JSON.stringify({
          tableReference: {
            projectId: config.project_id,
            datasetId: config.dataset,
            tableId: probe,
          },
          schema: { fields: [{ name: "verified", type: "BOOLEAN" }] },
          expirationTime: String(Date.now() + 3600000),
        }),
      },
    );
    await googleRequest(
      token,
      "bigquery",
      `/bigquery/v2/projects/${config.project_id}/queries`,
      {
        method: "POST",
        body: JSON.stringify({
          query: "SELECT 1 AS verified",
          useLegacySql: false,
          location: config.location,
          maximumBytesBilled: "1000000",
        }),
      },
    );
    return {
      project: config.project_id,
      dataset: config.dataset,
      location: dataset.location,
      verification_table_expires_in: "1 hour",
    };
  }
  const object = `${config.prefix}/.checks/${crypto.randomUUID()}.json`;
  await googleRequest(
    token,
    "storage",
    `/upload/storage/v1/b/${encode(config.bucket)}/o?uploadType=media&name=${encode(object)}&ifGenerationMatch=0`,
    {
      method: "POST",
      body: JSON.stringify({
        verified_at: new Date().toISOString(),
        service: "getmcpads",
      }),
    },
  );
  return { bucket: config.bucket, verification_object: object };
}

async function sheets(
  sql: Sql,
  env: Env,
  p: Principal,
  job: Job,
  destination: Destination,
  manifest: Manifest,
) {
  if (destination.config.type !== "google_sheets") return;
  const config = destination.config,
    token = await googleAccessToken(
      sql,
      env,
      p,
      destination.google_connection_id,
    );
  const columns = manifest.columns.length,
    rowCount = manifest.row_count + 1;
  if (columns * rowCount > 2000000)
    throw new DataError(
      "SHEETS_EXPORT_TOO_LARGE",
      "This report exceeds the two-million-cell Sheets export limit. Choose BigQuery or fewer fields.",
      422,
    );
  const base = `/v4/spreadsheets/${encode(config.spreadsheet_id)}`;
  let book = await googleRequest(
    token,
    "sheets",
    `${base}?fields=sheets(properties)`,
  );
  const stageTitle = "__gma_" + job.id.replaceAll("-", "");
  let stage = book.sheets?.find(
    (s: any) => s.properties.title === stageTitle,
  )?.properties;
  if (!stage) {
    const result = await googleRequest(token, "sheets", base + ":batchUpdate", {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: stageTitle,
                hidden: true,
                gridProperties: {
                  rowCount: Math.max(rowCount, 2),
                  columnCount: Math.max(columns, 1),
                },
              },
            },
          },
        ],
      }),
    });
    stage = result.replies[0].addSheet.properties;
    await saveProgress(sql, job, {});
  }
  const range = (row: number) => encode(`'${stageTitle}'!A${row}`);
  await checkpoint(sql, job);
  await googleRequest(
    token,
    "sheets",
    `${base}/values/${range(1)}?valueInputOption=RAW`,
    {
      method: "PUT",
      body: JSON.stringify({
        majorDimension: "ROWS",
        values: [manifest.columns.map((c) => c.name)],
      }),
    },
  );
  let offset = job.delivery_checkpoint?.offset ?? 2,
    writes = 0;
  for (
    let partIndex = job.delivery_checkpoint?.part ?? 0;
    partIndex < manifest.chunks.length;
    partIndex++
  ) {
    const part = manifest.chunks[partIndex];
    const result = await chunk(env, part.key);
    for (
      let start = job.delivery_checkpoint?.row ?? 0;
      start < result.rows.length;
      start += 1000
    ) {
      await checkpoint(sql, job);
      const values = result.rows
        .slice(start, start + 1000)
        .map((row) => manifest.columns.map((c) => row[c.name] ?? ""));
      await googleRequest(
        token,
        "sheets",
        `${base}/values/${range(offset)}?valueInputOption=RAW`,
        {
          method: "PUT",
          body: JSON.stringify({ majorDimension: "ROWS", values }),
        },
      );
      offset += values.length;
      await saveProgress(sql, job, {
        part: partIndex,
        row: start + values.length,
        offset,
      });
      if (++writes >= 20) continueDelivery();
    }
    await saveProgress(sql, job, { part: partIndex + 1, row: 0, offset });
  }
  book = await googleRequest(
    token,
    "sheets",
    `${base}?fields=sheets(properties)`,
  );
  let target = book.sheets?.find(
    (s: any) => config.sheet_id === undefined ? s.properties.title === config.sheet_name : s.properties.sheetId === config.sheet_id,
  )?.properties;
  if (config.sheet_id !== undefined && (!target || target.title !== config.sheet_name))
    throw new DataError("SHEET_CHANGED", "The data tab was renamed or removed. Reopen the export and select its destination again.", 409);
  if (config.sheet_name.startsWith("__gma_"))
    throw new DataError(
      "RESERVED_SHEET_NAME",
      "Choose a sheet name without the __gma_ prefix.",
    );
  if (!target) {
    const added = await googleRequest(token, "sheets", base + ":batchUpdate", {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: config.sheet_name,
                gridProperties: {
                  rowCount: Math.max(rowCount, 2),
                  columnCount: columns,
                },
              },
            },
          },
        ],
      }),
    });
    target = added.replies[0].addSheet.properties;
  }
  await checkpoint(sql, job);
  await googleRequest(token, "sheets", base + ":batchUpdate", {
    method: "POST",
    body: JSON.stringify({
      requests: [
        {
          updateSheetProperties: {
            properties: {
              sheetId: target.sheetId,
              gridProperties: {
                rowCount: Math.max(rowCount, target.gridProperties.rowCount),
                columnCount: Math.max(
                  columns,
                  target.gridProperties.columnCount,
                ),
                frozenRowCount: 1,
              },
            },
            fields:
              "gridProperties.rowCount,gridProperties.columnCount,gridProperties.frozenRowCount",
          },
        },
        {
          updateCells: {
            range: { sheetId: target.sheetId },
            fields: "userEnteredValue",
          },
        },
        {
          copyPaste: {
            source: {
              sheetId: stage.sheetId,
              startRowIndex: 0,
              endRowIndex: rowCount,
              startColumnIndex: 0,
              endColumnIndex: columns,
            },
            destination: {
              sheetId: target.sheetId,
              startRowIndex: 0,
              endRowIndex: rowCount,
              startColumnIndex: 0,
              endColumnIndex: columns,
            },
            pasteType: "PASTE_VALUES",
          },
        },
        { deleteSheet: { sheetId: stage.sheetId } },
      ],
    }),
  });
}

async function bigquery(
  sql: Sql,
  env: Env,
  p: Principal,
  job: Job,
  destination: Destination,
  manifest: Manifest,
) {
  if (destination.config.type !== "bigquery") return;
  const c = destination.config,
    token = await googleAccessToken(
      sql,
      env,
      p,
      destination.google_connection_id,
    );
  const base = `/bigquery/v2/projects/${c.project_id}`;
  const stage = "__gma_" + job.id.replaceAll("-", ""),
    tablePath = `${base}/datasets/${c.dataset}/tables`;
  const fields = manifest.columns.map((col) => ({
    name: col.name,
    type:
      col.type === "number"
        ? "FLOAT"
        : col.type === "date"
          ? "DATE"
          : col.type === "boolean"
            ? "BOOLEAN"
            : "STRING",
    mode: "NULLABLE",
  }));
  const createTable = async (table: string, temporary: boolean) =>
    googleRequest(
      token,
      "bigquery",
      tablePath,
      {
        method: "POST",
        body: JSON.stringify({
          tableReference: {
            projectId: c.project_id,
            datasetId: c.dataset,
            tableId: table,
          },
          schema: { fields },
          timePartitioning: { type: "DAY", field: "date" },
          ...(temporary
            ? {
                expirationTime: String(
                  new Date(job.expires_at).getTime() + 86400000,
                ),
              }
            : {}),
        }),
      },
      [409],
    );
  await createTable(stage, true);
  async function completed(jobId: string): Promise<boolean> {
    const result = await googleRequest(
      token,
      "bigquery",
      `${base}/jobs/${jobId}?location=${encode(c.location)}`,
      {},
      [404],
    );
    if (result._status === 404) return false;
    if (result.status?.state !== "DONE")
      throw new DataError(
        "BIGQUERY_PENDING",
        "BigQuery is processing this delivery. It will be checked again.",
        503,
        15,
      );
    if (result.status.errorResult)
      throw new DataError(
        "BIGQUERY_JOB_FAILED",
        "BigQuery rejected the delivery schema or query. Verify the destination configuration.",
        422,
      );
    return true;
  }
  let loads = 0;
  for (
    let index = job.delivery_checkpoint?.part ?? 0;
    index < manifest.chunks.length;
    index++
  ) {
    await checkpoint(sql, job);
    const loadId = `${stage}_load_${index}`;
    if (await completed(loadId)) {
      await saveProgress(sql, job, { part: index + 1 });
      if (++loads >= 20) continueDelivery();
      continue;
    }
    const result = await chunk(env, manifest.chunks[index].key);
    if (!result.rows.length) {
      await saveProgress(sql, job, { part: index + 1 });
      continue;
    }
    const boundary = "gma_" + job.id.replaceAll("-", "");
    const metadata = {
      jobReference: {
        projectId: c.project_id,
        jobId: loadId,
        location: c.location,
      },
      configuration: {
        load: {
          destinationTable: {
            projectId: c.project_id,
            datasetId: c.dataset,
            tableId: stage,
          },
          sourceFormat: "NEWLINE_DELIMITED_JSON",
          schema: { fields },
          writeDisposition: "WRITE_APPEND",
        },
      },
    };
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n${result.rows.map((r) => JSON.stringify(r)).join("\n")}\n\r\n--${boundary}--\r\n`;
    await googleRequest(
      token,
      "bigquery",
      `/upload/bigquery/v2/projects/${c.project_id}/jobs?uploadType=multipart`,
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
      [409],
    );
    if (!(await completed(loadId)))
      throw new DataError(
        "BIGQUERY_PENDING",
        "BigQuery is registering this load. It will be checked again.",
        503,
        15,
      );
    await saveProgress(sql, job, { part: index + 1 });
    if (++loads >= 20) continueDelivery();
  }
  await createTable(c.table, false);
  const target = await googleRequest(
    token,
    "bigquery",
    `${tablePath}/${c.table}`,
  );
  if (
    JSON.stringify(
      target.schema.fields.map((f: any) => ({ name: f.name, type: f.type })),
    ) !== JSON.stringify(fields.map((f) => ({ name: f.name, type: f.type })))
  )
    throw new DataError(
      "BIGQUERY_SCHEMA_MISMATCH",
      "The destination table has a different schema. Select a new table or restore the expected fields.",
      422,
    );
  const commitId = `${stage}_publish`;
  if (await completed(commitId)) return;
  await checkpoint(sql, job);
  const targetName = `\`${c.project_id}.${c.dataset}.${c.table}\``,
    stageName = `\`${c.project_id}.${c.dataset}.${stage}\``;
  const predicate =
    c.mode === "replace"
      ? "TRUE"
      : "source=@source AND account_id IN UNNEST(@accounts) AND date BETWEEN @start AND @end";
  const parameters =
    c.mode === "replace"
      ? []
      : [
          {
            name: "source",
            parameterType: { type: "STRING" },
            parameterValue: { value: job.query.source },
          },
          {
            name: "accounts",
            parameterType: { type: "ARRAY", arrayType: { type: "STRING" } },
            parameterValue: {
              arrayValues: job.query.account_ids.map((value) => ({ value })),
            },
          },
          ...(["start", "end"] as const).map((name) => ({
            name,
            parameterType: { type: "DATE" },
            parameterValue: { value: job.query.date_range[name] },
          })),
        ];
  await googleRequest(
    token,
    "bigquery",
    base + "/jobs",
    {
      method: "POST",
      body: JSON.stringify({
        jobReference: {
          projectId: c.project_id,
          jobId: commitId,
          location: c.location,
        },
        configuration: {
          query: {
            query: `BEGIN TRANSACTION; DELETE FROM ${targetName} WHERE ${predicate}; INSERT INTO ${targetName} SELECT * FROM ${stageName}; COMMIT TRANSACTION;`,
            useLegacySql: false,
            parameterMode: "NAMED",
            queryParameters: parameters,
            maximumBytesBilled: "10000000000",
          },
        },
      }),
    },
    [409],
  );
  if (!(await completed(commitId)))
    throw new DataError(
      "BIGQUERY_PENDING",
      "BigQuery is registering this publication. It will be checked again.",
      503,
      15,
    );
}

async function storage(
  sql: Sql,
  env: Env,
  p: Principal,
  job: Job,
  destination: Destination,
  manifest: Manifest,
) {
  if (destination.config.type !== "gcs") return;
  const c = destination.config,
    token = await googleAccessToken(
      sql,
      env,
      p,
      destination.google_connection_id,
    );
  const objects = manifest.chunks.map(
    (_, i) =>
      `${c.prefix}/runs/${job.id}/part-${String(i).padStart(6, "0")}.${c.format}`,
  );
  let writes = 0;
  for (
    let i = job.delivery_checkpoint?.part ?? 0;
    i < manifest.chunks.length;
    i++
  ) {
    await checkpoint(sql, job);
    const result = await chunk(env, manifest.chunks[i].key),
      objectName = `${c.prefix}/runs/${job.id}/part-${String(i).padStart(6, "0")}.${c.format}`;
    const body =
      c.format === "csv"
        ? csvHeader(manifest.columns) + csvRows(manifest.columns, result.rows)
        : result.rows.map((row) => JSON.stringify(row) + "\n").join("");
    await googleRequest(
      token,
      "storage",
      `/upload/storage/v1/b/${encode(c.bucket)}/o?uploadType=media&name=${encode(objectName)}&ifGenerationMatch=0`,
      {
        method: "POST",
        headers: {
          "Content-Type":
            c.format === "csv" ? "text/csv" : "application/x-ndjson",
        },
        body,
      },
      [412],
    );
    await saveProgress(sql, job, { part: i + 1 });
    if (++writes >= 20) continueDelivery();
  }
  await checkpoint(sql, job);
  await googleRequest(
    token,
    "storage",
    `/upload/storage/v1/b/${encode(c.bucket)}/o?uploadType=media&name=${encode(`${c.prefix}/runs/${job.id}/manifest.json`)}&ifGenerationMatch=0`,
    {
      method: "POST",
      body: JSON.stringify({
        schema_version: "1",
        columns: manifest.columns,
        row_count: manifest.row_count,
        objects,
        source: job.query.source,
        date_range: job.query.date_range,
        extracted_at: manifest.extracted_at,
        complete: true,
      }),
    },
    [412],
  );
}

export async function deliverDestination(
  sql: Sql,
  env: Env,
  p: Principal,
  job: Job,
  destination: Destination,
  manifest: Manifest,
) {
  if (job.delivery_checkpoint?.published) return;
  if (destination.config.type === "google_sheets")
    await sheets(sql, env, p, job, destination, manifest);
  else if (destination.config.type === "bigquery")
    await bigquery(sql, env, p, job, destination, manifest);
  else await storage(sql, env, p, job, destination, manifest);
  await saveProgress(sql, job, { ...job.delivery_checkpoint, published: true });
}
