import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { FuelError, getFuel } from "../api.ts";
import type { Ranking, Stop } from "../contract.ts";
import { milesText, poundsText } from "../format.ts";
import { useLocale } from "../i18n/index.tsx";
import { FIRST_SEARCH, FUELS, readFinderSearch, type Finder as FinderInputs, type Mode } from "../search.ts";
import { Choices, Field, PumpPrice, SelectField } from "./ui.tsx";

const route = getRouteApi("/");

export function Finder() {
  const search: FinderInputs = { ...FIRST_SEARCH, ...route.useSearch() };
  return (
    <section aria-labelledby="find-title" className="wrap pb-20 pt-12 lg:pb-28 lg:pt-16">
      <FinderIntro />
      <div className="mt-10 grid items-start gap-10 lg:grid-cols-[23rem_1fr] lg:gap-12">
        {/* Remounted when the address changes, so Back refills the form. */}
        <FinderForm key={JSON.stringify(search)} search={search} />
        <Results search={search} />
      </div>
    </section>
  );
}

function FinderIntro() {
  const { t } = useLocale();
  return (
    <div className="max-w-4xl">
      <h1 id="find-title" className="font-display text-hero font-medium">
        {t("find.title")}
      </h1>
      <p className="mt-6 max-w-2xl text-lead text-ink-2">{t("find.lead")}</p>
    </div>
  );
}

function FinderForm({ search }: { readonly search: FinderInputs }) {
  const { t } = useLocale();
  const navigate = route.useNavigate();
  const [mode, setMode] = useState<Mode>(search.mode);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = Object.fromEntries(new FormData(event.currentTarget));
    void navigate({
      search: (current) => ({ ...(current.lang && { lang: current.lang }), ...readFinderSearch({ ...typed, mode }) }),
      resetScroll: false,
    });
  }

  return (
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-line bg-raised p-5 sm:p-6">
      <Choices
        legend={t("find.mode")}
        options={[
          { value: "nearby", label: t("find.mode.nearby") },
          { value: "route", label: t("find.mode.route") },
        ]}
        value={mode}
        onPick={setMode}
        className="grid grid-cols-2 gap-2"
      />
      {mode === "nearby" ? (
        <Field
          key="near"
          label={t("find.near")}
          hint={t("find.placeHint")}
          name="near"
          defaultValue={search.near}
          required
          maxLength={40}
          autoComplete="postal-code"
        />
      ) : (
        <div key="journey" className="space-y-5">
          <Field label={t("find.from")} name="from" defaultValue={search.from} required maxLength={40} />
          <Field
            label={t("find.to")}
            hint={t("find.placeHint")}
            name="to"
            defaultValue={search.to}
            required
            maxLength={40}
          />
        </div>
      )}
      <SelectField
        label={t("find.fuel")}
        name="fuel"
        defaultValue={search.fuel}
        options={FUELS.map((fuel) => ({ value: fuel, label: t(`fuel.${fuel}`) }))}
      />
      <div className="grid grid-cols-2 items-end gap-4">
        <Field
          label={t("find.litres")}
          name="litres"
          type="number"
          inputMode="numeric"
          min={1}
          max={200}
          step={1}
          defaultValue={search.litres}
          required
        />
        <Field
          label={t("find.mpg")}
          name="mpg"
          type="number"
          inputMode="decimal"
          min={1}
          max={999.9}
          step={0.1}
          defaultValue={search.mpg}
          required
        />
      </div>
      <button type="submit" className="action w-full">
        {t("find.submit")}
      </button>
    </form>
  );
}

function useRanking({ mode, near, from, to, fuel, litres, mpg }: FinderInputs) {
  const fill = { fuel, litres, mpg };
  const [path, query] =
    mode === "route" ? (["along-route", { from, to, ...fill }] as const) : (["nearby", { near, ...fill }] as const);
  return useQuery({
    queryKey: ["fuel", path, query],
    queryFn: ({ signal }) => getFuel(path, query, signal),
  });
}

function Results({ search }: { readonly search: FinderInputs }) {
  const { t } = useLocale();
  const { data, error, isFetching, refetch } = useRanking(search);
  if (isFetching && !data) return <Skeleton label={t("find.loading")} />;
  if (error || !data) return <Failure error={error} onRetry={() => void refetch()} />;
  if (data.baseline === null) {
    return <Notice title={t("find.none.title")} body={t("find.none.body")} />;
  }
  return <Ranked ranking={data} baseline={data.baseline} />;
}

function Skeleton({ label }: { readonly label: string }) {
  return (
    <div role="status" className="space-y-3">
      <span className="text-ink-2">{label}</span>
      {[0, 1, 2].map((row) => (
        <div key={row} aria-hidden="true" className="h-32 animate-pulse rounded-2xl bg-line motion-reduce:animate-none" />
      ))}
    </div>
  );
}

function Notice({ title, body, children }: { readonly title: string; readonly body: string; readonly children?: ReactNode }) {
  return (
    <div role="status" className="rounded-2xl border border-line bg-raised p-6">
      <h2 className="font-display text-2xl font-medium">{title}</h2>
      <p className="mt-2 max-w-prose text-ink-2">{body}</p>
      {children}
    </div>
  );
}

export function Failure({ error, onRetry }: { readonly error: Error | null; readonly onRetry: () => void }) {
  const { t } = useLocale();
  const reason = error instanceof FuelError ? error.reason : "unavailable";
  return (
    <Notice title={t(`error.${reason}.title`)} body={t(`error.${reason}.body`)}>
      {reason === "unavailable" ? (
        <button type="button" onClick={onRetry} className="quiet mt-5">
          {t("error.retry")}
        </button>
      ) : null}
    </Notice>
  );
}

function Ranked({ ranking, baseline }: { readonly ranking: Ranking; readonly baseline: Stop }) {
  const { t } = useLocale();
  const { stationsFound, stations, attribution } = ranking;
  return (
    <div>
      <h2 className="mb-3 font-medium">
        <span role="status">
          {t(stationsFound === 1 ? "find.count.one" : "find.count.other", { count: stationsFound })}
        </span>
      </h2>
      <ol className="space-y-3">
        {stations.map((stop, index) => (
          <StopRow key={stop.nodeId} stop={stop} isBest={index === 0} isBaseline={stop.nodeId === baseline.nodeId} />
        ))}
      </ol>
      <p className="mt-5 max-w-prose text-sm text-ink-2">
        {t("find.distances")} {attribution}
      </p>
    </div>
  );
}

interface StopRowProps {
  readonly stop: Stop;
  readonly isBest: boolean;
  readonly isBaseline: boolean;
}

function StopRow({ stop, isBest, isBaseline }: StopRowProps) {
  const { locale, t } = useLocale();
  // Not every browser formats Welsh dates; British order is the next best, not the browser's own.
  const updated = new Intl.DateTimeFormat([locale, "en-GB"], { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });
  const facts = [
    stop.postcode,
    isBest && t("find.best"),
    isBaseline && t("find.nearest"),
    stop.isMotorway && t("find.motorway"),
    stop.isSupermarket && t("find.supermarket"),
  ].filter((fact) => fact !== false);
  return (
    <li className={`rounded-2xl p-5 sm:p-6 ${isBest ? "reg-teal" : "border border-line bg-raised"}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-56">
          <h3 className="text-lg font-semibold">{stop.tradingName}</h3>
          <p className="text-ink-2">{facts.join(" · ")}</p>
        </div>
        <p className="sm:text-right">
          <PumpPrice tenths={stop.priceTenthsPpl} className={isBest ? "text-6xl text-accent" : "text-4xl"} />
          <span className="block text-sm text-ink-2">{t("find.perLitre")}</span>
        </p>
      </div>
      <Saving stop={stop} isBaseline={isBaseline} />
      <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 border-t border-line pt-4">
        <Cost label={t("find.fill")} value={poundsText(stop.fillPence)} />
        <Cost
          label={t("find.drive")}
          value={poundsText(stop.drivePence)}
          note={t("find.driveMiles", { miles: milesText(stop.driveMetres) })}
        />
        <Cost label={t("find.total")} value={poundsText(stop.totalPence)} />
      </dl>
      <p className="mt-3 text-sm text-ink-2">
        {t("find.updated", { time: updated.format(new Date(stop.priceLastUpdatedIso)) })}
      </p>
    </li>
  );
}

function Saving({ stop, isBaseline }: { readonly stop: Stop; readonly isBaseline: boolean }) {
  const { t } = useLocale();
  if (isBaseline) return <p className="mt-3 text-ink-2">{t("find.same")}</p>;
  const amount = poundsText(Math.abs(stop.netSavingPence));
  return (
    <p className={`mt-3 text-lg font-semibold ${stop.netSavingPence < 0 ? "text-danger" : "text-accent"}`}>
      {t(stop.netSavingPence < 0 ? "find.costs" : "find.saves", { amount })}
      {stop.falseEconomy ? <span className="block text-base font-medium">{t("find.falseEconomy")}</span> : null}
    </p>
  );
}

function Cost({ label, value, note }: { readonly label: string; readonly value: string; readonly note?: string }) {
  return (
    <div>
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="font-mono font-medium">{value}</dd>
      {note ? <dd className="text-sm text-ink-2">{note}</dd> : null}
    </div>
  );
}
