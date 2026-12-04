# Contributing

Thanks for helping improve the Get MCP Ads Engine. Bug reports, fixes, new platform tools and documentation are all welcome.

## Before you start

- For a bug, open an issue with the steps to reproduce, what you expected and what happened.
- For a new feature or a new platform, open an issue first so we can agree on the shape before you write code.
- Security issues go to [SECURITY.md](SECURITY.md), never to a public issue.

## Contributor License Agreement

Every contributor signs the [Individual Contributor License Agreement](ICLA.md) once. If you contribute as part of your job, your employer signs the [Corporate Contributor License Agreement](CCLA.md).

When you open your first pull request, a bot asks you to sign by posting this comment:

> I have read the CLA Document and I hereby sign the CLA

We cannot merge a pull request until every author has signed.

## Development

Requirements: Node.js 22 or newer, pnpm 10, a local Postgres.

```bash
pnpm install
pnpm typecheck
pnpm test
```

The database tests need a disposable local database whose name ends with `_test`:

```bash
createdb getmcpads_engine_test
DATABASE_URL_TEST=postgresql://localhost:5432/getmcpads_engine_test pnpm test:db
```

## Pull requests

- Keep each pull request to one change, with tests.
- `pnpm typecheck` and `pnpm test` must pass.
- Write code and user-facing text in English.
- Do not add credentials, real account IDs or customer data, including in tests and fixtures.
- A new platform tool follows the existing source layout in `apps/mcp/src/sources/<platform>`, with read tools separate from write tools. Every write previews its change before it runs.

## License

By contributing, you agree that your contributions are licensed as described in the Contributor License Agreement, and published under the [AGPL-3.0](LICENSE).
