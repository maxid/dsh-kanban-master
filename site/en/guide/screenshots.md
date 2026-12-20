# Unified UI screenshots

These screenshots come from the Chrome test fixture (synthetic demo data, 41 `t-ui-*` tasks); no real tasks, sessions or personal paths.

<img src="/screenshots/ui-board-light.png" alt="Unified task board, light desktop: five state columns, 41 synthetic cards, blocked marker and toolbar" width="1440" height="900" loading="lazy">

<img src="/screenshots/ui-board-dark.png" alt="Unified task board, dark desktop: dark brown theme, five columns and readable cards" width="1440" height="900" loading="lazy">

<img src="/screenshots/ui-board-mobile.png" alt="Unified task board in a 390px phone viewport: horizontally scrolling columns" width="390" height="844" loading="lazy">

<img src="/screenshots/ui-detail-execution.png" alt="Execution task detail drawer: acceptance, execution config, run records, report, timeline and comments" width="1440" height="900" loading="lazy">

Regenerate: `KM_CAPTURE_UI_SCREENSHOTS=1 node --test --test-name-pattern="screenshot capture" tests/ui-browser.test.mjs` (after `npm test` passes; rebuild docs with `npm run docs:build`).
