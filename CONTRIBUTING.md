# Contributing

Thanks for helping. Blog Dawg is a TypeScript CLI in `packages/cli`.

## Set up

```sh
npm ci --prefix packages/cli
npm run check --prefix packages/cli    # build, then the full test suite
```

Tests use local servers and temporary folders. They need no API keys and make no network
calls, so keep it that way: mock any provider in the test.

## Releasing

`npm run release` from the repository root installs, tests and publishes `packages/cli`. It
needs an npm sign-in with access to the `@aliabassi` scope. `npm pack --dry-run ./packages/cli`
shows what would ship.

## Pull requests

- One change per pull request, with a test that fails without it.
- Keep the JSON output stable. Agents read it, so a renamed field is a breaking change.
- Use fictional names in examples and fixtures (Harbor Notes, `example.com`).
- Never commit keys, `.env` files or a blog's `.blogdawg/` folder.

## Reporting a security problem

Please do not open a public issue. Use GitHub's private vulnerability reporting on this
repository (Security, then "Report a vulnerability").
