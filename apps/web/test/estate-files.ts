/** The files `src/lab/estate-files.ts` embeds when Vite builds the site, read from disk for tests. */
const ROOT = Bun.fileURLToPath(new URL("../../../", import.meta.url));

export async function estateFiles(): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const pattern of ["pragma.ts", "apps/*/pragma.ts"]) {
    for (const path of new Bun.Glob(pattern).scanSync({ cwd: ROOT })) files[path] = await Bun.file(ROOT + path).text();
  }
  return files;
}
