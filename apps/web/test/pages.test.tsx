import { expect, test } from "bun:test";
import { UK_SEED_PACK } from "@open-fuel-finder/fuel-core";
import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import axe from "axe-core";
import { Window } from "happy-dom";
import { renderToString } from "react-dom/server";
import { makeStack } from "../../gateway/test/harness.ts";
import { cy } from "../src/i18n/cy.ts";
import { en } from "../src/i18n/en.ts";
import type { Locale } from "../src/i18n/index.tsx";
import { FIRST_SEARCH } from "../src/search.ts";
import { estateFiles } from "./estate-files.ts";

// Vite supplies these two when it builds the site.
const files = await estateFiles();
Bun.plugin({
  name: "vite-imports",
  setup(build) {
    build.onResolve({ filter: /\.css\?url$/ }, () => ({ path: "styles", namespace: "vite" }));
    build.onLoad({ filter: /^styles$/, namespace: "vite" }, () => ({ loader: "object", exports: { default: "/app.css" } }));
    build.onLoad({ filter: /src\/lab\/estate-files\.ts$/ }, () => ({
      loader: "object",
      exports: { ESTATE_FILES: files },
    }));
  },
});
const { routeTree } = await import("../src/routeTree.gen.ts");
// Loaded after the harness has registered its `cloudflare:workers` stub.
const { makeSite } = await import("../src/bff.ts");

const stack = makeStack({ SESSION_SIGNING_KEY: "", OAUTH_CLIENTS: "[]", MFT_TRADERS: "[]" });
await stack.index.index(UK_SEED_PACK);
const site = makeSite({ renderPage: () => new Response(""), enforceCsp: false });

/** What the page would fetch, from the real gateway and search, so the filled page is what gets checked. */
async function loadedQueries(): Promise<QueryClient> {
  const queryClient = new QueryClient();
  const { near, fuel, litres, mpg } = FIRST_SEARCH;
  const load = async (key: readonly unknown[], path: string, query: Record<string, string>) => {
    const request = new Request(`https://fuel.example/api/fuel/${path}?${new URLSearchParams(query)}`);
    const response = await site.fetch(request, { GATEWAY: { fetch: stack.gateway } });
    queryClient.setQueryData(key, await response.json());
  };
  const search = { near, fuel, litres, mpg };
  await load(["fuel", "nearby", search], "nearby", search);
  await load(["fuel", "spreads", fuel], "spreads", { fuel });
  return queryClient;
}

async function render(path: string, locale: Locale): Promise<string> {
  const router = createRouter({
    routeTree,
    context: { queryClient: await loadedQueries() },
    history: createMemoryHistory({ initialEntries: [`${path}?lang=${locale}`] }),
  });
  await router.load();
  return renderToString(<RouterProvider router={router} />);
}

async function violationsIn(html: string, locale: Locale): Promise<readonly string[]> {
  const page = new Window({ url: "https://fuel.example/" });
  page.document.write(
    html.includes("<html") ? html : `<html lang="${locale}"><head><title>Page</title></head><body>${html}</body></html>`,
  );
  const names = ["window", "document", "Node", "Element", "HTMLElement", "SVGElement", "NodeList"] as const;
  const held = names.map((name) => [name, Reflect.get(globalThis, name)] as const);
  for (const name of names) Reflect.set(globalThis, name, name === "window" ? page : Reflect.get(page, name));
  try {
    const { violations } = await axe.run(page.document.documentElement as unknown as Element, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
      // Needs computed styles. `contrast.test.ts` works it out from the tokens.
      rules: { "color-contrast": { enabled: false } },
    });
    return violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html: node }) => node).join(" ")}`);
  } finally {
    for (const [name, value] of held) Reflect.set(globalThis, name, value);
    await page.happyDOM.close();
  }
}

const TITLES = { "/": "find.title", "/traders": "sla.title", "/proof": "lab.title" } as const;

for (const locale of ["en-GB", "cy-GB"] as const) {
  // admits: integration: every page with real data, in each language, against axe's WCAG 2.2 AA rules
  test(`every page is accessible in ${locale}`, async () => {
    const messages = locale === "cy-GB" ? cy : en;
    for (const [path, title] of Object.entries(TITLES)) {
      const html = await render(path, locale);
      expect(html.replaceAll("&#x27;", "'")).toContain(messages[title]);
      expect([path, ...(await violationsIn(html, locale))]).toEqual([path]);
    }
    expect(await render("/", locale)).toContain("£3,600,000");
  });
}
