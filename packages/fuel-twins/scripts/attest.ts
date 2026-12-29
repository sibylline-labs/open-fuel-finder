/**
 * Runs the aggregator's owed simulation test and writes `dst/attestation.json` for HEAD.
 * Uses Bun's own APIs: nothing in this package imports `node:*`.
 */
import { attestPriceConservation } from "../src/index.ts";

const ROOT = Bun.fileURLToPath(new URL("../../../", import.meta.url));
const TARGET = "dst/attestation.json";
/** Everything whose behaviour the suite exercises. */
const SOURCES = ["apps/aggregator/src/rules.ts", "packages/fuel-core/src/*.ts", "packages/fuel-twins/src/*.ts"];

function git(...args: string[]): string {
  const { success, stdout, stderr } = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  if (!success) throw new Error(`git ${args[0]} failed: ${stderr.toString().trim()}`);
  return stdout.toString().trim();
}

const uncommitted = git("status", "--porcelain", "--", ".", ":!dst");
if (uncommitted !== "") {
  console.error(`Commit these first, so that the attestation names the code that ran:\n${uncommitted}`);
  process.exit(1);
}

const paths = SOURCES.flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT })]).toSorted();
const hasher = new Bun.CryptoHasher("sha256");
for (const path of paths) hasher.update(`${path}\n${await Bun.file(`${ROOT}${path}`).text()}\n`);

const attestation = attestPriceConservation({ commitSha: git("rev-parse", "HEAD"), suiteHash: hasher.digest("hex") });
const failed = attestation.results.filter(({ status }) => status !== "pass");
if (failed.length > 0) {
  console.error(JSON.stringify(failed, null, 2));
  process.exit(1);
}
await Bun.write(`${ROOT}${TARGET}`, `${JSON.stringify(attestation, null, 2)}\n`);
const seedsRun = attestation.results.map((result) => result.seedsRun).join(", ");
console.log(`${TARGET}: ${seedsRun} seeds passed at ${attestation.commitSha}`);
