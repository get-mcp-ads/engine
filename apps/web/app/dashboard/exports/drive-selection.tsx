export class PickerRequestError extends Error {
  constructor(message: string, public code: "SOURCE_RETRY", public retryAfterSeconds: number, public retryAt: string) {
    super(message);
  }
}
export async function pickerRequest(provider: string, body: unknown) {
  const response = await fetch(`/api/launcher-sources/${provider}/picker`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok) {
    if ((provider === "figma" || provider === "frameio") && value.code === "SOURCE_RETRY" &&
        Number.isSafeInteger(value.retryAfterSeconds) && value.retryAfterSeconds > 0 && value.retryAfterSeconds <= 365 * 86400 &&
        typeof value.retryAt === "string" && Number.isFinite(Date.parse(value.retryAt)))
      throw new PickerRequestError(value.error || `${provider === "figma" ? "Figma" : "Frame.io"} requested a wait before retrying.`, value.code, value.retryAfterSeconds, value.retryAt);
    throw new Error(value.error || "Please retry.");
  }
  return value;
}
