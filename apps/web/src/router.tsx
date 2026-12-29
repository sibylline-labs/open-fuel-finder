import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn, getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen.ts";

/** What `src/index.ts` passes with each page request. */
export interface PageContext {
  readonly nonce: string;
}

const readNonce = createIsomorphicFn()
  // The registered type depends on this router, so it cannot be inferred here.
  .server(() => (getGlobalStartContext() as PageContext | undefined)?.nonce)
  .client(() => undefined);

/** Plain text values, so an address reads `?near=CF10&litres=40` and a form without scripts makes the same one. */
const parseSearch = (text: string): Record<string, string> => Object.fromEntries(new URLSearchParams(text));

function stringifySearch(search: Readonly<Record<string, unknown>>): string {
  const given = Object.entries(search).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  const text = new URLSearchParams(given).toString();
  return text === "" ? "" : `?${text}`;
}

export function getRouter() {
  const nonce = readNonce();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false } },
  });
  return createRouter({
    routeTree,
    parseSearch,
    stringifySearch,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: "intent",
    ...(nonce !== undefined && { ssr: { nonce } }),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
