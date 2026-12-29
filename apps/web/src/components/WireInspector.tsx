import { useId, useState } from "react";
import { useLocale } from "../i18n/index.tsx";
import { SCENARIOS, wireFor, type Sent } from "../lab/registry.ts";
import { readWire } from "../lab/wire.ts";
import { Heading, PumpPrice } from "./ui.tsx";

const GOOD = wireFor(SCENARIOS["on-time"][0]);

/** Variants real feeds and API clients have been seen to send. */
const EXAMPLES = {
  pounds: GOOD.replace('"0142.7000"', '"1.427"'),
  mixed: GOOD.replace('"E10"', '"B7_Standard"').replaceAll(".000Z", ""),
  broken: GOOD.replace(/(\{\s*"fuel_type"[^}]*\})/, (price) => `${price},\n      ${price.replace("0142.7000", "10").replace("E10", "E5")}`),
} as const;

/** `key` this on the report, so a new one replaces what was typed. */
export function WireInspector({ lastReport }: { readonly lastReport: Sent | undefined }) {
  const { t } = useLocale();
  const id = useId();
  const report = lastReport ? wireFor(lastReport) : GOOD;
  const [text, setText] = useState(report);
  const examples = [
    ["report", report],
    ["pounds", EXAMPLES.pounds],
    ["mixed", EXAMPLES.mixed],
    ["broken", EXAMPLES.broken],
  ] as const;
  return (
    <section aria-label={t("wire.title")} className="reg-night py-20 lg:py-28">
      <div className="wrap">
        <Heading title={t("wire.title")}>{t("wire.lead")}</Heading>
        <ul className="mt-8 flex flex-wrap gap-2">
          {examples.map(([name, example]) => (
            <li key={name}>
              <button type="button" onClick={() => setText(example)} className="quiet">
                {t(`wire.example.${name}`)}
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-6 grid gap-8 lg:grid-cols-2">
          <div>
            <label htmlFor={id} className="mb-2 block font-medium">
              {t("wire.edit")}
            </label>
            <textarea
              id={id}
              value={text}
              onChange={(event) => setText(event.currentTarget.value)}
              spellCheck={false}
              rows={18}
              maxLength={20_000}
              className="control resize-y whitespace-pre font-mono text-sm leading-relaxed"
            />
          </div>
          <div aria-live="polite">
            <h3 className="mb-2 font-medium">{t("wire.read")}</h3>
            <Reading text={text} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Reading({ text }: { readonly text: string }) {
  const { t } = useLocale();
  const reading = readWire(text);
  if (reading.kind !== "page") {
    return <p className="font-medium text-danger">{t(reading.kind === "not-json" ? "wire.notJson" : "wire.notPage")}</p>;
  }
  const { prices, rejected } = reading;
  return (
    <>
      {prices.length === 0 ? <p>{t("wire.noPrices")}</p> : null}
      <ul className="space-y-3">
        {prices.map(({ fuelType, priceTenthsPpl, pumpChangedAtIso }, index) => (
          <li key={index} className="rounded-2xl bg-raised p-5">
            <div className="flex items-start justify-between gap-4">
              <span className="font-mono font-medium">{fuelType}</span>
              <PumpPrice tenths={priceTenthsPpl} className="text-5xl text-accent" />
            </div>
            <p className="mt-2">{t("wire.tenths", { count: priceTenthsPpl })}</p>
            <p className="text-sm text-ink-2">
              {pumpChangedAtIso === null ? t("wire.noChange") : t("wire.changedAt", { time: pumpChangedAtIso })}
            </p>
          </li>
        ))}
      </ul>
      {rejected.length > 0 ? (
        <div className="mt-4 font-medium text-danger">
          <p>{t("wire.rejected")}</p>
          <ul className="list-disc pl-5">
            {rejected.map(([code, count]) => (
              <li key={code}>
                {t(`wire.reject.${code}`)} <span className="font-mono">({count})</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
