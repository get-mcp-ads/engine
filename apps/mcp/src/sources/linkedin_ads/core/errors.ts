export class LinkedInMcpError extends Error {
  readonly statusCode?: number;
  readonly serviceErrorCode?: number | string;

  constructor(message: string, statusCode?: number, serviceErrorCode?: number | string) {
    super(message);
    this.name = "LinkedInMcpError";
    this.statusCode = statusCode;
    this.serviceErrorCode = serviceErrorCode;
  }
}

export function explain(statusCode: number | undefined, message: string): string {
  if (statusCode === 401) {
    return `${message} The LinkedIn access token is missing, expired or revoked. LinkedIn access tokens last 60 days; reconnect the platform.`;
  }
  if (statusCode === 403) {
    return `${message} The authenticated member has no role on this ad account, or the app is missing the r_ads, r_ads_reporting or rw_ads scope. For Development-tier writes, also check that this exact ad account ID is added in the app Advertising API account list.`;
  }
  if (statusCode === 426) {
    return `${message} LinkedIn refused the API version. Check the LinkedIn-Version header against the supported versions.`;
  }
  if (statusCode === 429) {
    return `${message} LinkedIn throttled the request. Reporting is capped at 45 million metric values per five minutes, so ask for fewer fields or a narrower date range.`;
  }
  return message;
}

export function formatMcpToolError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const statusCode = error instanceof LinkedInMcpError ? error.statusCode : undefined;
  const serviceErrorCode = error instanceof LinkedInMcpError ? error.serviceErrorCode : undefined;

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            success: false,
            error: explain(statusCode, message),
            statusCode,
            serviceErrorCode,
          },
          null,
          2,
        ),
      },
    ],
    isError: true,
  };
}
