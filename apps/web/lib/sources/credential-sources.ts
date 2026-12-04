export const CREDENTIAL_SOURCES = ["adjust", "rtb_house", "openai_ads"] as const;
export type CredentialSource = (typeof CREDENTIAL_SOURCES)[number];
export const isCredentialSource = (value: unknown): value is CredentialSource =>
  typeof value === "string" && (CREDENTIAL_SOURCES as readonly string[]).includes(value);
