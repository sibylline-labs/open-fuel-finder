import { wholePoundsText } from "../format.ts";
import { useLocale } from "../i18n/index.tsx";
import {
  HOSTING_MONTH_PENCE,
  HOSTING_TOTAL_PENCE,
  TENDER_MONTH_PENCE,
  TENDER_REFERENCE,
  TENDER_TOTAL_PENCE,
} from "../receipt.ts";
import { REPOSITORY } from "./Layout.tsx";
import { Heading } from "./ui.tsx";

export function Receipt() {
  const { t } = useLocale();
  const month = wholePoundsText(HOSTING_MONTH_PENCE);
  const tender = wholePoundsText(TENDER_TOTAL_PENCE);
  return (
    <section id="receipt" aria-label={t("receipt.title")} className="reg-teal py-20 lg:py-28">
      <div className="wrap grid items-start gap-12 lg:grid-cols-[1.1fr_1fr] lg:gap-20">
        <div>
          <Heading title={t("receipt.title")}>{t("receipt.lead", { tender, month })}</Heading>
          <h3 className="mt-10 text-xl font-semibold">{t("receipt.fair.title")}</h3>
          <p className="mt-2 max-w-prose text-ink-2">{t("receipt.fair.body")}</p>
          <a
            href={`${REPOSITORY}/blob/main/NOTICE.md`}
            className="mt-4 inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("receipt.notice")}
          </a>
        </div>
        <div className="reg-paper torn mx-auto w-full max-w-md px-6 pt-8 font-mono sm:px-8">
          <p className="text-center font-semibold">Open Fuel Finder</p>
          <p className="mb-6 text-center text-sm text-ink-2">{t("receipt.shop")}</p>
          <dl className="space-y-2.5">
            <Line label={t("receipt.plan")} value="$5" />
            <Line label={t("receipt.updates")} value={t("receipt.included")} />
            <Line label={t("receipt.estimate")} value={month} />
            <Line label={t("receipt.total")} value={wholePoundsText(HOSTING_TOTAL_PENCE)} isTotal />
            <Line label={t("receipt.tenderMonth")} value={wholePoundsText(TENDER_MONTH_PENCE)} />
            <Line label={t("receipt.tender")} value={tender} isTotal />
          </dl>
          <p className="mt-6 text-sm text-ink-2">{t("receipt.source", { reference: TENDER_REFERENCE })}</p>
        </div>
      </div>
    </section>
  );
}

function Line({ label, value, isTotal = false }: { readonly label: string; readonly value: string; readonly isTotal?: boolean }) {
  return (
    <div
      className={`flex items-baseline justify-between gap-4 ${isTotal ? "border-y border-dashed border-field py-2.5 text-lg font-bold" : ""}`}
    >
      <dt>{label}</dt>
      <dd className="shrink-0 text-right">{value}</dd>
    </div>
  );
}
