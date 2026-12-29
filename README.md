# Ostrakon

**Elections on a public ledger, with every rule enforced by the contract and every step left as a verifiable record.**

**Live site: https://obstinix.github.io/ostrakon/**

It runs on Sepolia, a public Ethereum test network, so it uses free test coins, not real money. The contract is at [`0x3E1C45fd1263Fa9Ba0d771a3361a309c17CC1111`](https://sepolia.etherscan.io/address/0x3E1C45fd1263Fa9Ba0d771a3361a309c17CC1111), and its source is [verified on Sourcify](https://sourcify.dev/server/repo-ui/11155111/0x3E1C45fd1263Fa9Ba0d771a3361a309c17CC1111). It has had no external audit.

Anyone can open an election and administer it. The admin registers voter addresses, then moves the election forward through **Registration → Voting → Ended**. Those phases never go backwards, and if the admin publishes a schedule, it binds them too. Without one, the admin decides when each phase ends. Each registered address votes once, and anyone can finalize the result. The web app reads everything straight from the chain, with or without a wallet, and rebuilds the full audit trail from contract events.

Each election is either an **open ballot**, where a vote counts and is public the moment it's cast, or a **secret ballot** (commit–reveal). In a secret ballot, voters seal a hash of their choice during Voting and reveal it in an extra **Reveal** phase, so nobody can see choices or running totals while voting is open. Reveal stays open for at least an hour, unless every sealed vote is revealed sooner, so an admin can't discard votes by closing it early.

Eligibility comes from direct registration, a **Merkle-root allowlist** for large electorates (listed voters register themselves with a proof as they vote), or both. Admins hand an election over in **two steps** (nominate, then the nominee accepts).

> **Choices don't stay secret forever.** In an open ballot, anyone can see which address voted for whom as soon as the vote is cast. In a secret ballot, the same becomes true when the voter reveals. Read [Security and privacy](#security-and-privacy) before using this for anything that matters.

![Elections ledger](docs/screenshots/ledger.png)
*Screenshots here show the sample elections from `npm run dev:demo` on a local chain. The live site shows only what people have created on the public contract.*

## Use the live site

Reading needs nothing: open the site and look at any election or the audit trail. To create an election or vote:

1. **Get a wallet.** Install [MetaMask](https://metamask.io/download/) or another browser wallet. On a phone, open the site in the browser inside your wallet app.
2. **Get free test ETH** for the network fee, from [Google Cloud](https://cloud.google.com/application/web3/faucet/ethereum/sepolia) (needs a Google account) or the [PoW faucet](https://sepolia-faucet.pk910.de/). Choose Ethereum Sepolia and paste your wallet address. Wallets often hide test networks, so your balance there may still look like zero; the site's account menu shows it.
3. **Connect.** Press **Connect wallet**. The site offers to switch your wallet to Sepolia.
4. **Create an election.** Press **New election**, name it and list the candidates. You are its admin.
5. **Register voters.** On the election's page, press **Manage election** and paste their wallet addresses. Include your own if you want to vote.
6. **Open voting.** Registration closes for good. Voters open the election's link, pick a candidate and confirm.
7. **Close voting and finalize.** The result is recorded on chain, and the **Audit** page shows every step.

Votes and voter addresses are public and can't be deleted.

## Run it locally

You need **Node.js ≥ 20.19** and **[Foundry](https://getfoundry.sh)** (`forge` and `anvil`).

```bash
curl -L https://foundry.paradigm.xyz | bash && foundryup
```

```bash
git clone https://github.com/obstinix/ostrakon && cd ostrakon
```

```bash
npm install
```

```bash
npm run dev
```

Open **http://localhost:5173**.

`npm run dev` does the following:
1. Compiles the contract.
2. Generates typed ABIs for the app.
3. Starts a local Anvil chain.
4. Deploys the contract.
5. Writes `web/public/deployment.json`.
6. Starts the web app, with an empty ledger.

`npm run dev:demo` does the same and also creates seven sample elections: one in each phase, a finalized winner, a finalized tie, a secret ballot open for sealed votes, and an allowlisted election (1,003 listed addresses) whose list file is served at `/allowlists/7.json`. The sample data exists only on that local chain and in the tests.

Nothing is copied by hand. Ctrl+C stops everything.

On Windows without bash, download the Foundry release zip from GitHub and put `forge.exe` and `anvil.exe` on your `PATH` or in `%USERPROFILE%\.foundry\bin`. The scripts look in both places, or you can set `FOUNDRY_BIN`.

### Wallet setup (only needed to act; reading works without one)

1. Run `npm run keys` to print the test accounts and their private keys. These are Anvil's **publicly known test keys**: never send real funds to them.
2. Import one of the keys into MetaMask (or any browser wallet).
3. Press **Connect wallet**. The app asks your wallet to switch to, or add, the Anvil network (chain id `31337`, RPC `http://127.0.0.1:8545`).

With `npm run dev:demo`, the accounts have these roles:

| Account | Good for seeing |
|---|---|
| #0 | Admin of elections 1, 3, 5, 6, 7: manage, open and close voting, open and close reveal, finalize, nominate a new admin |
| #1 | Admin of elections 2, 4 |
| #2, #3 | Voters who have voted, and sealed a vote in the secret ballot (verify-my-vote receipts) |
| #4, #5 | Can seal a secret vote in election 6, then reveal it once #0 opens Reveal |
| #5, #6 | Registered in election 1 but haven't voted (cast an open vote) |
| #4, #5, #6 | On the allowlist of election 7: load the list and vote with a proof |
| #7 | Not registered or listed anywhere (ineligible states) |

If you restart the chain while the app is running, the app tells you the contract is gone. `npm run chain:deploy` deploys it again (add `-- --demo` for the sample elections), and the open page picks it up by itself.

## What you can do

| Screen | |
|---|---|
| **Ledger** (home) | Every election with its phase, total votes, and your status (admin, registered, voted). Each row expands to show its creation transaction, block, admin, and voting window. |
| **Election** | Candidate cards with live tallies. Open a card to see votes and share, and to vote with a two-step confirm. Also shows your eligibility, the result or finalize action, and the full on-chain record of the election alongside a phase rail that follows your scroll. In a secret ballot, tallies show as *sealed* until Reveal. **Seal vote** computes the commitment in your browser and keeps a receipt (with a download), and **Reveal** uses that receipt, or one you paste from another device. The secret comes from a wallet signature, so **Recover with my wallet** can rebuild a lost receipt. In an allowlisted election, load the admin's list (from their link, a file, or a paste); your browser checks it against the on-chain root and your vote registers you with a proof. A nominated admin accepts the role here. |
| **Manage** | Admin only. Paste a voter list and see a preview first: checksum errors, repeats, already-registered addresses, and the zero address. Lists longer than 200 are sent in chunks. Build and publish a Merkle allowlist (and download the list file to share). Also: phase controls that say what each permanent step does before it is sent, finalize, and nominate / cancel a new admin. |
| **New election** | Anyone. Choose an open or secret ballot. Validates names, candidates, and the optional window (and reveal close) before anything is sent. |
| **Audit** | A live, filterable feed of every contract event, with block, transaction, and decoded arguments. **Verify my vote** lists what the chain recorded for your address: counted votes with their (public) candidate, and sealed votes as "choice hidden". |
| **How it works** | What the chain guarantees and what it doesn't. |

The footer shows the contract, network and latest block; the account menu shows your role and balance. With several wallets installed you choose one by name (EIP-6963). The app detects and explains: no wallet, a locked wallet, the wrong network (with a one-click switch), an unreachable chain, and a contract missing at the saved address. Transactions are checked against the chain before your wallet is asked to sign, and their progress is announced: **Check → Sign → Pending → Confirmed** (with block and confirmations). An account that can't pay the network fee is told before signing. A rejected signature, a failure and a transaction that was sent but not yet confirmed are told apart. A transaction your wallet cancels or replaces with a different one is reported as not having happened.

<table><tr>
<td><img src="docs/screenshots/election.png" alt="Election page with candidate cards"></td>
<td><img src="docs/screenshots/lifecycle.png" alt="On-chain record with phase rail"></td>
</tr><tr>
<td><img src="docs/screenshots/admin.png" alt="Admin voter-list preview"></td>
<td><img src="docs/screenshots/audit.png" alt="Audit trail and verify my vote"></td>
</tr><tr>
<td><img src="docs/screenshots/secret-ballot.png" alt="Secret ballot with sealed tallies"></td>
<td><img src="docs/screenshots/allowlist.png" alt="Allowlisted election, voter on the list"></td>
</tr></table>

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React screens<br/>(web/src/routes)"]
    CL["Chain layer<br/>runtime.tsx · hooks.ts · tx.ts · errors.ts"]
    RD["reads.ts · logs.ts<br/>(framework-agnostic)"]
    W["Wallet<br/>(EIP-1193 / EIP-6963)"]
  end
  subgraph Node["Public Sepolia nodes, or Anvil locally"]
    C["Ostrakon.sol"]
    L[("Event logs")]
  end
  DJ["deployment.json<br/>address · chain · deploy block"]

  DJ --> CL
  UI --> CL --> RD
  RD -- "eth_call (getElections, getTallies, …)" --> C
  RD -- "eth_getLogs" --> L
  CL -- "once per block: block number, code at address, new events" --> Node
  CL -- "simulate (eth_call), then ask to sign" --> W
  W -- "signed tx" --> C
  C -- "emits" --> L
  LS["scripts/lifecycle.ts"] -. "same reads.ts" .-> RD
```

- **One chain layer.** All chain access goes through `web/src/chain/`. Reads are plain functions in `reads.ts`, used by the app *and* by the scripted verification, so tests assert through the same paths users see.
- **Event-driven.** Contract events invalidate cached reads. There's no per-candidate polling, and nothing is polled while the tab is hidden.
- **Built for public nodes.** `logs.ts` reads the history in block ranges each node accepts, moves to the next node when one fails, keeps final blocks in the browser, and re-reads the newest ones. Networks are settings in `scripts/lib/networks.ts`.
- **No raw errors in the DOM.** `decodeError` maps the contract's custom errors to curated sentences by name. Anything unknown gets a generic line, and the raw error goes to the console only.
- The deployment address is loaded at runtime from `deployment.json`, so a redeploy doesn't need a rebuild.

Stack choices and rejected alternatives: [docs/STACK.md](docs/STACK.md). Visual system: [docs/DESIGN.md](docs/DESIGN.md).

## Contract API (`contracts/src/Ostrakon.sol`)

| Function | Who | When | Effect / returns |
|---|---|---|---|
| `createElection(name, candidates[], votingStart, votingEnd)` | anyone (becomes admin) | any time | New open-ballot id. Name 1–80 bytes; 2–32 unique candidates of 1–64 bytes; optional window (0 = unset), both times in the future and in order. Emits `ElectionCreated`. |
| `createSecretElection(name, candidates[], votingStart, votingEnd, revealEnd)` | anyone (becomes admin) | any time | Same rules, plus a Reveal phase. An optional `revealEnd` requires `votingEnd` and must be at least an hour after it. |
| `registerVoter(id, voter)` | admin | Registration | Rejects zero or duplicate addresses. Emits `VoterRegistered`. |
| `registerVoters(id, voters[])` | admin | Registration | ≤ 200 per call; silently skips zero, repeated, and already-registered addresses. Returns the number added. |
| `advancePhase(id)` | admin | Registration, Voting, Reveal | Moves one phase forward (open: Voting → Ended; secret: Voting → Reveal → Ended). Reverts `ScheduleNotReached` if a set time hasn't passed, and `RevealWindowOpen` if sealed votes are unrevealed and Reveal opened less than an hour ago. Emits `PhaseChanged`. |
| `transferAdmin(id, newAdmin)` | admin | any | Step 1: nominates a non-zero address (replaces any earlier nominee). Admin unchanged. Emits `AdminTransferStarted`. |
| `acceptAdmin(id)` | the nominee | any | Step 2: becomes admin. Emits `AdminTransferred`. |
| `cancelAdminTransfer(id)` | admin | any | Withdraws the nomination. |
| `setAllowlist(id, root, uri)` | admin | Registration | Publishes (or replaces, or clears with 0) the Merkle root of eligible addresses and a link (≤ 256 bytes) to the list file. Emits `AllowlistSet`. |
| `registerWithProof(id, proof[])` | a listed address | Registration, Voting | Registers the caller if the proof shows it is on the list. |
| `voteWithProof(id, candidateIndex, proof[])` / `commitVoteWithProof(id, commitment, proof[])` | a listed (or registered) address | Voting | Registers (if needed) and votes / seals in one transaction. |
| `vote(id, candidateIndex)` | registered voter, once | Voting (open ballot) | Increments the tally. Emits `Voted(id, voter, candidateIndex)`. |
| `commitVote(id, commitment)` | registered voter, once | Voting (secret ballot) | Stores `keccak256(abi.encode(chainid, contract, id, voter, candidateIndex, salt))`, computed locally. Emits `VoteCommitted`. |
| `revealVote(id, candidateIndex, salt)` | the committer, once | Reveal | Checks the commitment, then counts the vote. Emits `Voted`. Unrevealed commitments are never counted. |
| `finalize(id)` | anyone, once | Ended | Records the winner (lowest index among the top tally) or a tie. Emits `Finalized`. |
| `syncPhase(id)` | anyone | any | Records a schedule-driven phase change as an event (reads already reflect it). |
| `getElection(id)` / `getElections(offset, limit)` | view | | Summary (effective phase, window, counts, result). Pages ≤ 100. |
| `getCandidates(id)` / `getTallies(id)` | view | | Names and all tallies in one call each. |
| `isRegistered(id, a)` / `hasVoted(id, a)` / `voterCount(id)` | view | | `hasVoted` means voted (open) or committed (secret). |
| `hasRevealed(id, a)` / `commitmentOf(id, a)` | view | | Secret ballot status and the stored commitment. |
| `getAllowlist(id)` | view | | The allowlist root and link. |
| `getVoters(id, offset, limit)` | view | | Paginated, **public** voter list. The same data is in the `VoterRegistered` events anyway. |
| `getVoterStatuses(a, offset, limit)` | view | | One account's registered, voted/committed, and revealed flags across elections, in one call. |
| `phaseOf(id)` | view | | Effective phase: the later of the stored phase and the schedule. |

The contract has custom errors throughout, NatSpec on every external function, no external calls, no ether, and bounded loops.

## Verification

| | Command | Result |
|---|---|---|
| Contract tests (unit + fuzz + invariant) | `npm run test:contracts` | 114 passed (incl. 6 invariants) |
| Coverage | `npm run coverage` | 100% lines, statements, branches, functions |
| Frontend unit tests | `npm run test:web` | 51 passed |
| Scripted lifecycle (open, secret, allowlist, hand-over) | `npm run lifecycle` | 50 assertions passed |
| Browser E2E (Playwright) | `npm run test:e2e:all` | Chrome, Firefox, WebKit, Pixel 7, iPhone 14: all pass (Firefox here needs `PLAYWRIGHT_BROWSERS_PATH`, see VERIFICATION.md) |
| Lighthouse 12.6 (production build) | see VERIFICATION.md | desktop 100 · 100 · 100 · 100, mobile 87 · 100 · 100 · 100, CLS 0 |
| Remote deploy script guards | `npm run test:deploy` | 28 checks passed (local chain posing as chain 4242) |
| Lint, typecheck, build | `npm run lint` · `npm run typecheck` · `npm run build` | clean |
| Gas | `npm run gas` / `npm run gas:report` | `.gas-snapshot` |

Details and gaps are in [docs/VERIFICATION.md](docs/VERIFICATION.md); the Slither triage is in [docs/SECURITY.md](docs/SECURITY.md). CI runs these checks on every push, except the gas report, Lighthouse and Slither.

## Security and privacy

What the contract guarantees:
- Only registered addresses vote, once each, only while voting is open.
- Tallies can't be edited.
- Phases only move forward.
- Registration closes for good when voting opens, so the admin can't add voters after seeing early results.
- A published schedule binds the admin.
- Reveal can't be closed while votes are still sealed until it has been open for an hour.
- **Secret ballots:** while voting is open, the chain holds only commitments, so nobody can see choices or running totals. A commitment binds chain, contract, election, and voter, so it can't be replayed by another voter or elsewhere. Only revealed votes count.

What it **doesn't** do:
- **No lasting ballot secrecy.** Open ballot: the candidate index is in the `vote` calldata and the `Voted` event. Secret ballot: the choice becomes public at reveal. Either way, anyone can eventually link an address to its choice.
- **Secret-ballot trade-offs:**
  - Voting takes a second transaction.
  - A vote that isn't revealed isn't counted, so losing the receipt (choice + salt) loses the vote.
  - During Reveal, late revealers can see the partial count and choose not to reveal (selective abort).
  - A voter can still prove their vote by revealing it to someone else, and salts are only as random as the browser's `crypto.getRandomValues`.
- **The admin's timing.** Without a schedule, the admin chooses when to close voting. In an open ballot the count is public meanwhile, so they could close it while their favourite is ahead. The same goes for Reveal after its first hour. A schedule set at creation rules this out, and the election page says whether there is one.
- **No identity.** Eligibility means "the admin listed this address." The admin can register addresses they control, including their own.
- **No coercion resistance.** A voter can prove how they voted.
- **The voter list is public,** both through `getVoters` and through events.
- **Censorship.** A block producer or RPC provider could delay transactions, which matters most near a scheduled close. Timestamps are only accurate to about one block.
- **Admin key loss:** a lost admin key can stall an unscheduled election (nobody else can advance it). Setting a schedule means the election ends without its admin. Hand-over is two-step, so a mistyped address can't take or strand an election.
- **Allowlist trust:** the root is the admin's word, like direct registration. Voters must get the list file from the admin; the app refuses a file whose root doesn't match the chain.
- **Recovery signature:** sign the receipt-recovery message only on Ostrakon. Anyone holding that signature can work out your sealed choice before you reveal (not change it).
- **It lives on a test network.** Test networks are shut down eventually, and the elections on them go too. Sepolia is supported as of December 2026; [a shutdown in 2027 has been proposed](https://ethereum-magicians.org/t/sepolia-testnet-replacement-sunsetting/28647).
- **It depends on public nodes.** The site reads through free public nodes run by others. If all of them fail it says so, and a node could in principle return wrong data. The explorer link on each transaction is an independent check.
- **The first visit reads the whole history.** For a year of blocks that takes under a minute, with a progress figure; after that only new blocks are read.
- **No external audit.** Nobody independent has reviewed the contract. Don't use it for elections with real consequences.

Details: [docs/SECURITY.md](docs/SECURITY.md).

## Scripts

| | |
|---|---|
| `npm run dev` | Chain, contract and app in one command, starting empty |
| `npm run dev:demo` | The same with seven sample elections |
| `npm run chain:deploy` | Redeploy onto an already-running local chain (`-- --demo` adds the sample elections) |
| `npm run keys` | Print test accounts and their test keys |
| `npm test` | Contract tests plus frontend unit tests |
| `npm run test:e2e` | Isolated chain on :8546, E2E build, Playwright in installed Chrome (`PW_CHANNEL=""` for bundled Chromium) |
| `npm run test:e2e:all` | The same on Chrome, Firefox, WebKit, Pixel 7 and iPhone 14, each with a freshly seeded chain (`npx playwright install firefox webkit` first) |
| `PERF=1 npm run test:e2e -- e2e/perf.spec.ts` | Scroll frame times at 4× CPU throttling |
| `npm run lifecycle` | Scripted full lifecycle on an isolated chain on :8547 |
| `npm run deploy:remote` | Deploy to a public chain and write its record to `deployments/` (dry run without `--yes`) |
| `npm run verify:remote` | Check that record: the code on chain is this build (`--publish` submits the source to Sourcify) |
| `npm run build:site` | Build the public site for GitHub Pages |
| `npm run test:deploy` | Check the deploy script's guards on a throwaway chain on :8548 |
| `npm run lint` · `typecheck` · `build` · `coverage` · `gas` | |

## Deploying to a public chain
`npm run build` produces a static site in `dist/`. It reads `deployment.json` at runtime, which says where the contract is and which public nodes, explorer and faucets to use.

Networks are listed in `scripts/lib/networks.ts`; Sepolia is there. A dry run checks everything and sends nothing:
```bash
npm run deploy:remote -- --chain sepolia
```
Add `--yes` to deploy with that key, or skip keys altogether with `--wallet` instead: a page opens on your computer and you approve the deployment in MetaMask or another browser wallet. It never creates sample data.
- **Key handling:** the script asks for the private key on the terminal and doesn't show it. The key is only used in memory: never saved, never printed, even in errors. The script refuses Anvil's public test keys on any chain but the local one.
- **Before sending:** it prints the chain, deployer, balance and estimated cost, and stops if the balance can't cover it, or if a record for that chain already exists.
- **After sending:** it checks that code exists at the new address and writes `deployments/<chainId>.json`. That file holds only public information.

For a chain that isn't listed, set `OSTRAKON_DEPLOY_RPC` and `OSTRAKON_PUBLIC_RPC`. Only the public one is written to the record, so a deploy URL that carries an API key stays private. `npm run test:deploy` checks all of this against a throwaway local chain.

### Publishing the site
Every push to `main` runs all checks. If they pass, the workflow compares the code on chain with this build, runs `npm run build:site` and publishes `dist/` to GitHub Pages. The site is built for `/ostrakon/` with the record in `deployments/11155111.json`. Pages can't route addresses itself, so the build writes a file for each screen and for the first 200 elections. Later elections and the Manage page open through `404.html`, which works but has a 404 status.

To move to another network: add it to `scripts/lib/networks.ts`, deploy, and point `scripts/build-site.ts` and `scripts/verify-remote.ts` at the new record. Elections don't move with it.

## Repository map
```
contracts/src/Ostrakon.sol        the contract
contracts/test/                   unit, fuzz, invariant tests
deployments/                      the public contract's record (no secrets)
scripts/                          dev, deploy, site build, seed, lifecycle, e2e orchestration
web/src/chain/                    chain layer (reads, runtime, tx, errors, wallet)
web/src/routes/                   screens
web/src/styles/tokens.css         every design token
e2e/                              Playwright tests
docs/                             STACK, DESIGN, SECURITY, VERIFICATION
.github/workflows/ci.yml          every check above on each push, then the live site
```

## Author
Developed by Piyush Pandey ([obstinix](https://github.com/obstinix)). Source: https://github.com/obstinix/ostrakon.

Licensed under the [Boost Software License 1.0](LICENSE).
