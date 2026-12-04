export type NativeField = {
  name?: string;
  description?: string;
  formula?: string;
  requiredLevel?: string;
  requiresTargetingEndpoint?: boolean;
  dataLevels?: string[];
  apiField: string;
  type?: string;
  format?: string;
  actionType?: string;
  category?: string;
  levels?: string[];
  compatibleResources?: string[];
  incompatibleSegments?: string[];
  incompatibleBreakdowns?: string[];
  requiredFields?: string[];
  requiresCombination?: string[];
  cannotCombineWith?: string[];
  isInsightsField?: boolean;
  incompatibleWith?: string[];
  requiresSegment?: string;
  groupingRules?: {
    maxOneFrom?: string[];
    excludes?: string[];
    requiresAny?: string[];
    requiresAll?: string[];
  };
  supportedMetrics?: string[];
};
export type NativeReportFields = {
  metrics: Record<string, NativeField>;
  dimensions: Record<string, NativeField>;
  breakdowns?: Record<string, NativeField>;
};
