export const APPLE_REPORT_CATALOG = {
  metrics: [
    { key: "impressions", description: "Native Apple ad impressions." },
    { key: "taps", description: "Native Apple ad taps." },
    {
      key: "localSpend",
      format: "json",
      description:
        "Native spend money object; preserves amount and account currency.",
    },
    {
      key: "ttr",
      description:
        "Native tap-through rate. Do not sum or average row rates to calculate a total.",
    },
    {
      key: "cpt",
      format: "json",
      description:
        "Native cost per tap money object; preserves amount and currency.",
    },
    {
      key: "tapInstalls",
      description:
        "Native tap-attributed installs, kept separate from total installs.",
    },
    {
      key: "totalInstalls",
      description:
        "Native total attributed installs, including Apple's supported attribution types.",
    },
    {
      key: "tapNewDownloads",
      description: "Native new downloads attributed to an ad tap.",
    },
    {
      key: "tapRedownloads",
      description: "Native redownloads attributed to an ad tap.",
    },
  ],
  dimensions: [
    "deviceClass",
    "ageRange",
    "gender",
    "countryCode",
    "adminArea",
    "locality",
    "storefront",
    "countryOrRegion",
  ].map((key) => ({
    key,
    description:
      "Apple report grouping. Availability depends on the report level; get_report validates compatible dimensions.",
  })),
};
