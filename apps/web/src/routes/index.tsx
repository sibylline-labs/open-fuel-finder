import { createFileRoute } from "@tanstack/react-router";
import { Finder } from "../components/Finder.tsx";
import { Receipt } from "../components/Receipt.tsx";
import { SpreadBoard } from "../components/SpreadBoard.tsx";
import { pageTitle } from "../i18n/index.tsx";
import { readFinderSearch } from "../search.ts";

export const Route = createFileRoute("/")({
  validateSearch: readFinderSearch,
  head: ({ match }) => ({ meta: [{ title: pageTitle(match.search.lang, "find.title") }] }),
  component: () => (
    <>
      <Finder />
      <SpreadBoard />
      <Receipt />
    </>
  ),
});
