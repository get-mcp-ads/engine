export type LinkedInMetricCategory =
  | "core"
  | "spend"
  | "engagement"
  | "video"
  | "document"
  | "event"
  | "conversion"
  | "lead"
  | "job"
  | "reach"
  | "viral"
  | "messaging"
  | "revenue"
  | "calculated";

export type LinkedInMetricFormat =
  | "number"
  | "currency"
  | "percentage"
  | "ratio"
  | "duration";

export interface LinkedInMetricDefinition {
  key: string;
  name: string;
  description: string;
  category: LinkedInMetricCategory;
  format: LinkedInMetricFormat;
  apiField: string;
  type: "api" | "calculated";
  formula?: string;
  dependencies?: string[];
  incompatibleWith?: string[];
}

export type LinkedInDimensionCategory =
  | "entity"
  | "time"
  | "demographic"
  | "delivery"
  | "creative"
  | "attribute";

export interface LinkedInDimensionDefinition {
  key: string;
  name: string;
  description: string;
  category: LinkedInDimensionCategory;
  apiField: string;
  requiredLevel?: string;
  incompatibleWith?: string[];
}
