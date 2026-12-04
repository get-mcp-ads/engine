import { LinkedInMcpError } from "../../core/errors.js";

export type TargetingCriteriaInput = {
  include?: Record<string, string[]>[];
  exclude?: Record<string, string[]>;
};

const FACET_PREFIX = "urn:li:adTargetingFacet:";

export function facetUrn(name: string): string {
  const urn = name.startsWith(FACET_PREFIX) ? name : `${FACET_PREFIX}${name}`;
  if (!/^urn:li:adTargetingFacet:[A-Za-z]+$/.test(urn)) {
    throw new LinkedInMcpError(
      `"${name}" is not a targeting facet. Call linkedin_get_targeting_facets for the list, for example locations or industries.`,
      400,
    );
  }
  return urn;
}

function restliValue(value: string): string {
  return encodeURIComponent(value).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function clause(group: Record<string, string[]>): string {
  const parts = Object.entries(group).map(([facet, values]) => {
    if (!Array.isArray(values) || values.length === 0) {
      throw new LinkedInMcpError(`Targeting facet ${facet} was given no value.`, 400);
    }
    const encoded = values.map((v) => restliValue(String(v))).join(",");
    return `${encodeURIComponent(facetUrn(facet))}:List(${encoded})`;
  });
  return `(or:(${parts.join(",")}))`;
}

export function serialiseTargetingCriteria(input: TargetingCriteriaInput): string {
  const include = input.include ?? [];
  if (include.length === 0) {
    throw new LinkedInMcpError(
      "A targeting criteria needs at least one include group. LinkedIn also requires a location facet on most planning endpoints.",
      400,
    );
  }
  const parts = [`include:(and:List(${include.map(clause).join(",")}))`];
  if (input.exclude && Object.keys(input.exclude).length > 0) {
    parts.push(`exclude:${clause(input.exclude)}`);
  }
  return `(${parts.join(",")})`;
}

export function targetingFromCampaign(criteria: unknown): TargetingCriteriaInput | undefined {
  if (!criteria || typeof criteria !== "object") return undefined;
  const source = criteria as {
    include?: { and?: { or?: Record<string, string[]> }[] };
    exclude?: { or?: Record<string, string[]> };
  };
  const include = (source.include?.and ?? [])
    .map((group) => group.or)
    .filter((group): group is Record<string, string[]> => Boolean(group));
  if (include.length === 0) return undefined;
  return { include, ...(source.exclude?.or ? { exclude: source.exclude.or } : {}) };
}
