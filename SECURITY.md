# Security

## Reporting a vulnerability

Email hello@getmcpads.com with the subject "Security". Include the affected version or commit, the steps to reproduce and the impact you expect. Do not open a public issue.

We acknowledge reports within three business days and keep you informed until the fix is released. We credit reporters who want to be credited.

## Scope

In scope: this repository, the code it ships and its default configuration.

Out of scope: vulnerabilities in the ad platforms themselves, issues that need a compromised server or admin access to the instance, and findings from automated scanners without a working proof of concept.

## Supported versions

Only the latest version on the `main` branch receives security fixes. Self-hosted instances should update regularly.

## Running your own instance

- Keep `TOKEN_ENCRYPTION_KEY`, `AUTH_SECRET`, `DATA_INTERNAL_SECRET` and `OIDC_SIGNING_JWK` secret, and back them up. Platform tokens are encrypted with `TOKEN_ENCRYPTION_KEY`.
- Serve the dashboard and the Workers over HTTPS only.
- Leave `ALLOW_REGISTRATION` unset unless you want anyone to be able to create an account.
- Give each platform app only the permissions you use.
