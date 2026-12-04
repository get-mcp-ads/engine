# Amazon native write contracts

`operations.json` contains 39 single-entity request schemas extracted from Amazon's public OpenAPI specifications on 2026-09-16:

- [Sponsored Products v3 JSON](https://d1y2lf8k3vrkfu.cloudfront.net/openapi/en-us/dest/SponsoredProducts_prod_3p.json) (`amazon-sp.json`; generates `sp-expression.json`)
- [Sponsored Brands v4 JSON](https://d3a0d0y2hgofx6.cloudfront.net/openapi/en-us/sponsored-brands/4-0/openapi.json) (`amazon-sb.json`)
- [Brands targeting v3 YAML](https://d3a0d0y2hgofx6.cloudfront.net/openapi/en-us/sponsored-brands/3-0/openapi.yaml) (`amazon-sb3.json` after YAML-to-JSON conversion)
- [Sponsored Display v3 YAML](https://d3a0d0y2hgofx6.cloudfront.net/openapi/en-us/sponsored-display/3-0/openapi.yaml) (`amazon-sd.json` after conversion)

The extraction dereferences schemas, merges `allOf` object properties, removes documentation-only fields, and unwraps bulk arrays. It preserves request/response media types, nested creative fields, enum values and constraints. The runtime adds explicit required parent identifiers where older Amazon specifications omit them, single-entity confirmation, paused creation, ownership checks and lossless numeric identifier serialization. SD creative properties allow combinations; target `oneOf` branches remain distinct.

Reporting: [ad reports](https://advertising.amazon.com/API/docs/en-us/guides/reporting/v3/report-types/ad), [advertised product reports](https://advertising.amazon.com/API/docs/en-us/guides/reporting/v3/report-types/advertised-product). `sbAds` is explicitly marked preview by Amazon and excludes legacy campaigns without multi-ad-group support. Purchase KPIs use click-attributed columns for all three sponsored products, not mixed click/view totals.

Media: [Creative Asset Library specification](https://d3a0d0y2hgofx6.cloudfront.net/openapi/en-us/creative-asset-library/creative-asset-library-openapi.yaml). Upload uses Amazon's signed S3 URL without forwarding bearer credentials; registration requires a workspace/profile-bound token. Native asset files are refreshed from authenticated metadata, not guessed or scraped from retail pages.
