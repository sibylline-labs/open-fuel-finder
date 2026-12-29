import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { SlaSimulator } from "../components/SlaSimulator.tsx";
import { WireInspector } from "../components/WireInspector.tsx";
import { pageTitle, useLocale } from "../i18n/index.tsx";
import { SCENARIOS, type Sent } from "../lab/registry.ts";

export const Route = createFileRoute("/traders")({
  head: ({ match }) => ({ meta: [{ title: pageTitle(match.search.lang, "sla.title") }] }),
  component: Traders,
});

function Traders() {
  const { t } = useLocale();
  const [reports, setReports] = useState<readonly Sent[]>(SCENARIOS["one-minute-over"]);
  const lastReport = reports.at(-1);
  return (
    <>
      <section aria-labelledby="sla-title" className="wrap pb-20 pt-12 lg:pb-28 lg:pt-16">
        <h1 id="sla-title" className="max-w-4xl font-display text-hero font-medium">
          {t("sla.title")}
        </h1>
        <p className="mb-12 mt-6 max-w-2xl text-lead text-ink-2">{t("sla.lead")}</p>
        <SlaSimulator reports={reports} onChange={setReports} />
      </section>
      <WireInspector key={JSON.stringify(lastReport)} lastReport={lastReport} />
    </>
  );
}
