import type { GSCMetricDefinition } from "./types.js";

export const GSC_METRIC_CATALOG: GSCMetricDefinition[] = [
  {
    key: "clicks",
    name: "Clicks",
    description: "Number of clicks from Google Search results to your site",
    category: "performance",
    format: "number",
    apiField: "clicks",
    type: "api",
  },
  {
    key: "impressions",
    name: "Impressions",
    description: "Number of times your site appeared in Google Search results",
    category: "performance",
    format: "number",
    apiField: "impressions",
    type: "api",
  },
  {
    key: "ctr",
    name: "CTR",
    description: "Click-through rate: clicks / impressions (percentage)",
    category: "performance",
    format: "percent",
    apiField: "ctr",
    type: "api",
  },
  {
    key: "position",
    name: "Average Position",
    description: "Average ranking position in Google Search results (1 = top)",
    category: "performance",
    format: "position",
    apiField: "position",
    type: "api",
  },
];

export function getMetricByKey(key: string): GSCMetricDefinition | undefined {
  return GSC_METRIC_CATALOG.find(
    (m) => m.key === key || m.apiField === key
  );
}
