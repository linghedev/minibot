# Contributing to minibot

[简体中文](CONTRIBUTING.md) · English · [Home](README.en.md) · [Architecture](docs/architecture/runtime.en.md) · [Repository conventions (Chinese)](AGENTS.md)

Bug fixes, documentation improvements and tests are welcome. A problem you can reproduce is a good first contribution.

## Reporting issues

Search [existing issues](https://github.com/linghedev/minibot/issues) first. Include your OS, CPU architecture, Node.js version, server and Runner versions, a minimal reproduction, expected behavior and actual behavior. For UI issues, add the browser version and a redacted screenshot.

Remove `.env` contents, database URLs, pairing codes, webhook URLs, credentials, internal hostnames and chat content. Keep sensitive details of security reports out of public issues.

## Local development

Clone your fork and create a branch for your change. Install Git, Node.js 22.19+, the pnpm version pinned in [package.json](package.json) and PostgreSQL 16+.

1. Run `pnpm install --frozen-lockfile` in the repository root.
2. [Create a dedicated development database](docs/deploy.en.md#prepare-postgresql). Create the gitignored `.env` file at the repository root and replace the sample login, database and directory below. Keep your team's live database and files separate. The server runs migrations on startup.
3. Run `pnpm dev:server` and `pnpm dev:web` in separate terminals. The first reads `.env` and starts the server on port 3000 with a local workspace Runner. The second prints a Vite URL and proxies `/api` and `/ws`. Open the Vite URL and follow [first-run setup](README.en.md#quick-start) to connect a model.

```dotenv
DATABASE_URL=postgres://minibot_dev:YOUR_PASSWORD@127.0.0.1:5432/minibot_dev
HOST=127.0.0.1
MINIBOT_HOME=/absolute/path/to/minibot-dev
```

For real model calls, enter a key in the UI or configure the provider in the server environment. Your provider may charge for usage. To explore static designs, run `pnpm --filter @minibot/web build --mode design` and serve the [design build](docs/deploy.en.md#static-designs) at the site root.

## Code map

| Change                                            | Start here                                                                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Chat, settings or document UI                     | [Web](apps/web) · Read the [web conventions](apps/web/AGENTS.md) and [design guide](DESIGN.md) first, both in Chinese. |
| Authentication, dispatch, model proxy or database | [Server](apps/server) · [Code structure (Chinese)](docs/architecture.md)                                               |
| Bot execution, tools or device policy             | [Runner](apps/runner) · [Mac app control](apps/computer-use)                                                           |
| Web API contracts and Runner messages             | [Protocol](packages/protocol) · [Minibot Doc](packages/doc)                                                            |
| Packaging, services or macOS client               | [CLI](apps/cli) · [systemd](packages/service) · [Desktop](apps/desktop)                                                |

The server and Runner communicate through the protocol package. Import other packages by their declared names and list them as dependencies. Validate external data with Zod at the boundary. Write source comments in Chinese. Place `*.test.ts` files next to the code they exercise. After schema changes, run `pnpm --filter @minibot/server db:generate --name change_name` and include both SQL and metadata for review.

## Verify your changes

```sh
pnpm check
pnpm test
pnpm build
```

- `check` runs formatting, lint, unused code and dependency checks, and type checking. Use `pnpm fix` for formatting and review the resulting diff.
- `test` reads `.env` at the repository root. Database suites need a test role that can connect to the database in `DATABASE_URL` and create temporary databases. Override `DATABASE_URL` for this command if needed. Without it, database suites are skipped. The helper drops its temporary databases and stale `minibot_test_` databases. Use an isolated test instance.
- `build` bundles the web app and CLI. Run `node apps/cli/dist/cli.mjs --version` to verify the entry point. Check the [CLI bundler config](apps/cli/tsdown.config.ts) when changing runtime dependencies. `pnpm build:runner` builds standalone Runners separately and requires Bun.
- On a Mac, `pnpm dev:desktop` connects to an existing HTTPS development site. `pnpm build:desktop` writes the app and DMG to `apps/desktop/dist/mac/`. For distribution, follow the [signing instructions](docs/deploy.en.md#macos-client) for `MINIBOT_MAC_SIGN_IDENTITY` and `MINIBOT_MAC_NOTARY_PROFILE`. Run `pnpm test:computer` for native Mac control changes.
- `pnpm eval:prompt` makes billable model calls. Run it for prompt evaluation only with appropriate credentials and budget.

## Pull requests

Keep the change focused. Explain why it's needed, how to reproduce the problem and what you tested. Include before and after screenshots for UI changes. Note skipped checks, migration effects and upgrade steps. Leave credentials, build products and dependency directories out of commits.

Use `<action>(<module>): <Chinese summary>` for commit titles, for example `fix(web): 恢复群聊切换前的草稿`. See [repository conventions (Chinese)](AGENTS.md). Keep the [README](README.en.md), [deployment guide](docs/deploy.en.md) and their Chinese counterparts in sync when commands, environment variables or error messages change. For changes to repository structure, dependencies or commands, also update section 6.1 and the change log in the [PRD (Chinese)](docs/prd/v1-prd.md). Check both languages and the [offline viewer](docs/architecture/runtime.html#en/overview) when editing diagrams.
