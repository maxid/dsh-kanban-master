# Contributing

Run these commands from the repository root. The plugin and site have separate dependencies. Full browser coverage requires a local Chrome installation.

```bash
npm ci
npm run check
npm ci --prefix site
npm run docs:check
```

## Verify your changes

- **Board:** the UI entry point is `client.js`. Extend `tests/ui-browser.test.mjs` and check narrow screens, dark mode and keyboard navigation.
- **Task behavior:** cover changes in `src/` with regression tests. Preserve owner checks, version conflict handling and human acceptance.
- **Site:** preview with `npm run docs:dev` and keep both languages in sync. Use `npm run audit:site` to check the built pages. Refresh demo screenshots with `npm run assets:site` after UI changes.

Reproduce problems in a separate workspace with synthetic data. Do not attach personal ledgers or raw sessions.
