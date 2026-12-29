import { expect, test } from "bun:test";

const HOST_MODULES = ["node:*", "bun", "bun:*", "cloudflare:*"];

// admits: boundary-io: the DST Seed Lab loads this package in a browser, and a host import can arrive through any package below it
test("bundles for a browser with no host module left in it", async () => {
  const { success, outputs } = await Bun.build({
    entrypoints: [Bun.fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    target: "browser",
    external: HOST_MODULES,
  });
  expect(success).toBe(true);
  const imports = new Bun.Transpiler({ loader: "js" }).scanImports(await outputs[0]!.text());
  expect(imports.map(({ path }) => path)).toEqual([]);
});
