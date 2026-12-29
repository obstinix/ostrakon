// `npm run build:site`: the public website, ready for GitHub Pages, in dist/.
//   - built for the path it is served under
//   - with the public deployment record, never the one a local `npm run dev` left in web/public
//   - with a real file for every address, because Pages has no server-side routing
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isLocal, parseDeployment } from "../web/src/chain/deployment.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const base = process.env.SITE_BASE || "/ostrakon/";
const file = process.env.SITE_RECORD || join(root, "deployments/11155111.json");

const record = parseDeployment(JSON.parse(readFileSync(file, "utf8")));
if (!record || (isLocal(record) && !process.env.SITE_RECORD)) {
  console.error(`build:site: ${file} is not a public deployment record`);
  process.exit(1);
}
const build = spawnSync(
  process.execPath,
  [join(root, "node_modules/vite/bin/vite.js"), "build", "--config", "web/vite.config.ts", "--base", base],
  { cwd: root, stdio: "inherit" },
);
if (build.status !== 0) process.exit(build.status ?? 1);

rmSync(join(dist, "allowlists"), { recursive: true, force: true }); // sample data from `npm run dev:demo`
writeFileSync(join(dist, "deployment.json"), JSON.stringify(record, null, 2) + "\n");

// Pages serves new.html for /new. Election pages exist only on chain, so the first ones are prepared and
// any other address gets 404.html, which is the same app: it works, only with a 404 status.
const page = join(dist, "index.html");
mkdirSync(join(dist, "e"), { recursive: true });
const pages = ["new", "audit", "how", "404", ...Array.from({ length: 200 }, (_, i) => `e/${i + 1}`)];
for (const p of pages) copyFileSync(page, join(dist, `${p}.html`));
console.log(`\nbuilt for ${base}, reading ${record.address} on ${record.chainName}; ${pages.length + 1} pages`);
