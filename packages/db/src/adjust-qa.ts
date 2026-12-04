import type { AdjustReport } from "./adjust";

export function compareAdjustReports(actual: AdjustReport, reference: AdjustReport): string[] {
  const differences: string[] = [];
  if (actual.partial || actual.truncated || reference.partial || reference.truncated) return ["A partial or truncated report cannot validate a complete reference."];
  const compare = (left: unknown, right: unknown, path: string) => {
    if (typeof left === "number" && typeof right === "number") {
      if (!Number.isFinite(left) || !Number.isFinite(right) || Math.abs(left - right) > 1e-9 * Math.max(1, Math.abs(left), Math.abs(right))) differences.push(path);
      return;
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      if (left.length !== right.length) { differences.push(`${path}.length`); return; }
      for (let index = 0; index < left.length; index++) compare(left[index], right[index], `${path}[${index}]`);
      return;
    }
    if (left !== null && right !== null && typeof left === "object" && typeof right === "object" && !Array.isArray(left) && !Array.isArray(right)) {
      const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!Object.hasOwn(a, key) || !Object.hasOwn(b, key)) differences.push(`${path}.${key}`);
        else compare(a[key], b[key], `${path}.${key}`);
      }
      return;
    }
    if (left !== right) differences.push(path);
  };
  for (const key of ["appToken", "environment", "dateRange", "dimensions", "metrics", "currency", "utcOffset", "attribution", "osNames", "filters", "totalRows", "totals"] as const) compare(actual[key], reference[key], key);
  const order = (report: AdjustReport) => [...report.rows].sort((a, b) => {
    const identity = (row: typeof a) => JSON.stringify(report.dimensions.map(key => row[key]));
    return identity(a).localeCompare(identity(b));
  });
  compare(order(actual), order(reference), "rows");
  return [...new Set(differences)];
}
