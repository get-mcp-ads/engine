import { DataError } from "./contracts";
import { NATIVE_REPORT_FIELDS } from "./report-fields.generated";

export function finiteNumber(value: unknown): number | null {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    typeof value === "object" ||
    typeof value === "boolean"
  )
    return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
export function metaActionValue(raw: unknown, event: string): number | null {
  if (!Array.isArray(raw)) return null;
  const matches = raw.filter((v) => v?.action_type === event);
  return matches.length > 1
    ? null
    : matches.length
      ? finiteNumber(matches[0].value)
      : 0;
}
export const META_PURCHASE_METRICS = [
  "purchases",
  "purchase_value",
  "cpa",
  "roas",
];
export function metaMetricValue(
  row: Record<string, unknown>,
  key: string,
  purchaseEvent = "omni_purchase",
): string | number | null {
  if (META_PURCHASE_METRICS.includes(key)) {
    const spend = finiteNumber(row.spend),
      purchases = metaActionValue(row.actions, purchaseEvent),
      revenue = metaActionValue(row.action_values, purchaseEvent);
    if (key === "purchases") return purchases;
    if (key === "purchase_value") return revenue;
    if (key === "cpa")
      return purchases && spend !== null ? spend / purchases : null;
    return spend && revenue !== null ? revenue / spend : null;
  }
  const field = NATIVE_REPORT_FIELDS.meta_ads.metrics[key];
  if (!field) return null;
  if (
    field.type === "calculated" &&
    field.requiredFields?.some(
      (dependency) => {
        const native = NATIVE_REPORT_FIELDS.meta_ads.metrics[dependency]?.apiField ?? dependency;
        return row[native] === undefined || row[native] === null;
      },
    )
  )
    return null;
  if (field.actionType) {
    if (
      field.apiField.startsWith("cost_per_") &&
      (!Array.isArray(row[field.apiField]) ||
        !(row[field.apiField] as any[]).some(
          (action) => action?.action_type === field.actionType,
        ))
    )
      return null;
    return metaActionValue(row[field.apiField], field.actionType);
  }
  const value = row[key] ?? row[field.apiField];
  if (
    Array.isArray(value) &&
    ![
      "actions",
      "action_values",
      "unique_actions",
      "cost_per_action_type",
      "cost_per_unique_action_type",
    ].includes(key) &&
    value.length === 1 && value[0]?.value !== undefined
  )
    return finiteNumber(value[0]?.value);
  if (Array.isArray(value) || (value && typeof value === "object"))
    return JSON.stringify(value);
  if (field.format === "string") return typeof value === "string" ? value : null;
  return finiteNumber(value);
}
export function requireMetaGranularity(
  body: Record<string, any>,
  breakdowns: string[],
) {
  for (const query of body.evidence?.source_queries ?? []) {
    if (breakdowns.some((key) => !query.breakdowns?.includes(key)))
      throw new DataError(
        "INCOMPATIBLE_FIELDS",
        "These Meta metrics cannot share the requested breakdown. Use separate reports; unsegmented totals must not be copied into segmented rows.",
        422,
      );
  }
}
export function expandMetaActionRows(
  rows: Record<string, any>[],
  dimensions: string[],
) {
  if (!dimensions.length) return rows;
  return rows.flatMap((row) => {
    const arrays = Object.entries(row).filter(
      ([, value]) =>
        Array.isArray(value) && value.some((item) => item?.action_type),
    );
    const key = (item: any) =>
      JSON.stringify(dimensions.map((d) => item[d] ?? null));
    const combinations = new Map<string, any>();
    for (const [, items] of arrays)
      for (const item of items as any[])
        if (dimensions.every((d) => item[d] !== undefined))
          combinations.set(key(item), item);
    if (!combinations.size)
      throw new DataError(
        "INCOMPLETE_META_REPORT",
        "Meta did not return the requested action dimensions. No aggregate values were substituted.",
        502,
      );
    return [...combinations].map(([joinKey, item]) => ({
      ...row,
      ...Object.fromEntries(dimensions.map((d) => [d, item[d]])),
      ...Object.fromEntries(
        arrays.map(([field, items]) => [
          field,
          (items as any[]).filter((action) => key(action) === joinKey),
        ]),
      ),
    }));
  });
}
export function metaRequestedMetrics(metrics: string[]) {
  return [
    ...new Set(
      metrics.flatMap((key) =>
        META_PURCHASE_METRICS.includes(key)
          ? ["spend", "actions", "action_values"]
          : [key],
      ),
    ),
  ];
}
