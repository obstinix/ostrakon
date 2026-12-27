# Verification

How each claim about Ostrakon is checked, and what is not covered. CI runs the automated checks on every push.

| Check | Command | Result |
|---|---|---|
| Contract tests: unit, fuzz, invariant | `npm run test:contracts` | 114 pass, including one suite of 6 invariants |
| Contract coverage | `npm run coverage` | 100% of lines, statements, branches and functions |
| Frontend unit tests | `npm run test:web` | 51 pass |
| Scripted lifecycle through the app's own read code | `npm run lifecycle` | 50 assertions pass |
| Browser tests | `npm run test:e2e:all` | 38 pass on desktop Chrome, 37 on Firefox, 36 on WebKit, 39 on Pixel 7 and 37 on iPhone 14 emulation; the rest are skipped where they don't apply |
| Remote deploy script guards | `npm run test:deploy` | 23 checks pass |
| Lint, types, build | `npm run lint`, `typecheck`, `build` | Clean, no warnings allowed |
| Dependencies | `npm audit` | No known vulnerabilities |

## Browser tests

`scripts/e2e.ts` builds the app with a test wallet and gives every browser project its own fresh chain. The test wallet forwards to Anvil, so all transactions are real. Lock, chain-switch and multi-wallet cases use stub providers that go through the app's real wallet connector.

The tests cover reading without a wallet, open and sealed votes, reveal with a stored, pasted or recovered receipt, voter lists, allowlists, admin hand-over, phase changes with their confirmation, unreachable or missing contracts, keyboard-only voting, reduced motion and 360 px layouts. Pages that can show errors are also scanned for raw error text.

The test wallet is not part of production builds:

```bash
npm run build && grep -rlE 'Mock Connector|__OSTRAKON_E2E__' dist/ | wc -l   # 0
```

On some Windows machines Playwright's Firefox fails to start from its default folder with `spawn UNKNOWN`. Copy the browser elsewhere and point Playwright at the copy:

```bash
cp -r ~/AppData/Local/ms-playwright/firefox-* <dir>/
PLAYWRIGHT_BROWSERS_PATH=<dir> npm run test:e2e -- --projects=firefox
```

## Lighthouse

Version 12.6.0 on the production build, ledger page, local chain:

| | Performance | Accessibility | Best practices | SEO | LCP | CLS |
|---|---|---|---|---|---|---|
| Desktop | 100 | 100 | 100 | 100 | 0.8 s | 0 |
| Mobile, simulated slow 4G | 87 | 100 | 100 | 100 | 3.7 s | 0 |

On mobile, the largest paint waits for the script and for the chain reads the ledger needs.

## Not covered

- **A real MetaMask extension.** To check by hand: run `npm run dev:demo` and `npm run keys`, import key #4, connect, vote in election 1, seal a vote in election 6, switch networks and back, lock the wallet, and vote in election 7 with the list from the admin's link.
- **Physical phones.** Pixel 7 and iPhone 14 are emulated.
- **The app on a public network.** The contract has not been deployed to one yet. The event reader has been run against real Sepolia nodes (2026-12-27): three different node routes returned the same 33,034 events for a busy contract over 20,000 blocks.
