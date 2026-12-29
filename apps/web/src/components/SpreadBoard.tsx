import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { fillCostPence, tenthsPpl } from "@open-fuel-finder/fuel-core";
import { useState } from "react";
import { getFuel } from "../api.ts";
import type { Spread, Spreads } from "../contract.ts";
import { poundsText, pplText, readTenths } from "../format.ts";
import { useLocale, type MessageKey } from "../i18n/index.tsx";
import { FIRST_SEARCH, FUELS } from "../search.ts";
import { Failure } from "./Finder.tsx";
import { Field, Heading, PumpPrice, SelectField } from "./ui.tsx";

const route = getRouteApi("/");
/** A full tank in a family car, as the spreads route assumes. */
const TANK_LITRES = 55;

export function SpreadBoard() {
  const { t } = useLocale();
  const { fuel = FIRST_SEARCH.fuel } = route.useSearch();
  const navigate = route.useNavigate();
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["fuel", "spreads", fuel],
    queryFn: ({ signal }) => getFuel("spreads", { fuel }, signal),
  });
  return (
    <section aria-label={t("spread.title")} className="reg-night py-20 lg:py-28">
      <div className="wrap">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <Heading title={t("spread.title")}>{t("spread.lead", { litres: TANK_LITRES })}</Heading>
          <div className="w-full sm:w-64">
            <SelectField
              label={t("find.fuel")}
              value={fuel}
              options={FUELS.map((value) => ({ value, label: t(`fuel.${value}`) }))}
              onPick={(picked) =>
                void navigate({ search: (current) => ({ ...current, fuel: picked }), resetScroll: false })
              }
            />
          </div>
        </div>
        <div className="mt-12">
          {isPending ? (
            <p role="status">{t("spread.loading")}</p>
          ) : error ? (
            <Failure error={error} onRetry={() => void refetch()} />
          ) : (
            <Board spreads={data} />
          )}
        </div>
      </div>
    </section>
  );
}

function Board({ spreads }: { readonly spreads: Spreads }) {
  const { t } = useLocale();
  const { uk, regions } = spreads;
  const cheap = uk.supermarket.medianTenthsPpl;
  return (
    <div className="grid gap-12 lg:grid-cols-[1fr_1.25fr] lg:gap-16">
      <div>
        <dl className="grid grid-cols-2 gap-6">
          <Median label={t("spread.supermarket")} segment={uk.supermarket} />
          <Median label={t("spread.motorway")} segment={uk.motorway} />
        </dl>
        {uk.spreadPencePerFill === null ? (
          <p className="mt-6 max-w-prose text-ink-2">{t("spread.missing")}</p>
        ) : (
          <p className="mt-8">
            <span className="block text-ink-2">{t("spread.extra")}</span>
            <span className="font-mono text-6xl font-semibold text-coral">{poundsText(uk.spreadPencePerFill)}</span>
          </p>
        )}
        {cheap === null ? null : <SignPrice supermarketTenths={cheap} />}
      </div>
      <Regions regions={regions} />
    </div>
  );
}

function Median({ label, segment }: { readonly label: string; readonly segment: Spread["all"] }) {
  const { t } = useLocale();
  return (
    <div className="border-t-2 border-line pt-3">
      <dt className="text-ink-2">{label}</dt>
      <dd className="mt-3">
        {segment.medianTenthsPpl === null ? (
          <span className="text-3xl font-semibold leading-none">{t("spread.noData")}</span>
        ) : (
          <PumpPrice tenths={segment.medianTenthsPpl} className="text-6xl" />
        )}
      </dd>
      <dd className="mt-2 text-sm text-ink-2">
        {t(segment.stations === 1 ? "spread.stations.one" : "spread.stations.other", { count: segment.stations })}
      </dd>
    </div>
  );
}

/** Lets a driver price the sign in front of them, whether or not motorway data is connected. */
function SignPrice({ supermarketTenths }: { readonly supermarketTenths: number }) {
  const { t } = useLocale();
  const [typed, setTyped] = useState("169.9");
  const sign = readTenths(typed);
  const isPlausible = sign !== null && sign >= 500 && sign <= 5000;
  const extra = isPlausible
    ? fillCostPence(tenthsPpl(sign), TANK_LITRES) - fillCostPence(tenthsPpl(supermarketTenths), TANK_LITRES)
    : null;
  return (
    <div className="mt-10 rounded-2xl bg-raised p-5 sm:p-6">
      <Field
        label={t("spread.sign")}
        hint={t("spread.signHint")}
        error={isPlausible ? undefined : t("spread.signInvalid")}
        inputMode="decimal"
        autoComplete="off"
        maxLength={6}
        value={typed}
        onChange={(event) => setTyped(event.currentTarget.value)}
      />
      <output className="mt-5 block" aria-live="polite">
        {extra === null ? null : (
          <>
            <span className={`block font-mono text-5xl font-semibold ${extra > 0 ? "text-coral" : "text-accent"}`}>
              {poundsText(Math.abs(extra))}
            </span>
            <span className="text-ink-2">
              {t(extra >= 0 ? "spread.signExtra" : "spread.signLess", { litres: TANK_LITRES })}
            </span>
          </>
        )}
      </output>
    </div>
  );
}

function Regions({ regions }: Pick<Spreads, "regions">) {
  const { t } = useLocale();
  const price = (tenths: number | null) => (tenths === null ? t("spread.noData") : pplText(tenths));
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t("spread.table")}>
      <table className="w-full border-collapse">
        <caption className="pb-3 text-left font-medium">{t("spread.table")}</caption>
        <thead>
          <tr className="border-b border-field text-left text-sm text-ink-2">
            <th scope="col" className="py-2 pr-3 font-medium">
              {t("spread.region")}
            </th>
            {(["spread.supermarket", "spread.motorway", "spread.all"] as const).map((key) => (
              <th key={key} scope="col" className="py-2 pl-3 text-right font-medium">
                {t(key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {regions.map(({ region, supermarket, motorway, all }) => (
            <tr key={region} className="border-b border-line">
              <th scope="row" className="py-2.5 pr-3 text-left font-medium">
                {t(`region.${region}` as MessageKey)}
              </th>
              {[supermarket, motorway, all].map(({ medianTenthsPpl }, column) => (
                <td key={column} className="py-2.5 pl-3 text-right font-mono">
                  {price(medianTenthsPpl)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
