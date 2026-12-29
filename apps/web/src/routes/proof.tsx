import { createFileRoute } from "@tanstack/react-router";
import { EstateGraph } from "../components/EstateGraph.tsx";
import { SeedLab } from "../components/SeedLab.tsx";
import { Heading } from "../components/ui.tsx";
import { pageTitle, useLocale } from "../i18n/index.tsx";
import { ESTATE_FILES } from "../lab/estate-files.ts";

export const Route = createFileRoute("/proof")({
  head: ({ match }) => ({ meta: [{ title: pageTitle(match.search.lang, "lab.title") }] }),
  component: Proof,
});

function Proof() {
  const { t } = useLocale();
  return (
    <>
      <section aria-labelledby="lab-title" className="reg-teal pb-20 pt-12 lg:pb-28 lg:pt-16">
        <div className="wrap">
          <h1 id="lab-title" className="max-w-4xl font-display text-hero font-medium">
            {t("lab.title")}
          </h1>
          <p className="mb-12 mt-6 max-w-2xl text-lead text-ink-2">{t("lab.lead")}</p>
          <SeedLab />
        </div>
      </section>
      <section aria-label={t("graph.title")} className="py-20 lg:py-28">
        <div className="wrap">
          <Heading title={t("graph.title")}>{t("graph.lead")}</Heading>
          <div className="mt-12">
            <EstateGraph files={ESTATE_FILES} />
          </div>
        </div>
      </section>
    </>
  );
}
