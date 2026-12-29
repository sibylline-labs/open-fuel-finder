import { useState, type FormEvent } from "react";
import { pplText, readTenths } from "../format.ts";
import { useLocale } from "../i18n/index.tsx";
import { replay, SCENARIO_IDS, SCENARIOS, type Judged, type ScenarioId, type Sent } from "../lab/registry.ts";
import { Field, PumpPrice } from "./ui.tsx";

const LATEST_MINUTE = 120;
const LIMIT_MINUTES = 30;

const twoDigits = (value: number) => String(value).padStart(2, "0");

/** Minutes after 9 am as a clock time. */
const clock = (minutes: number) => `${twoDigits(9 + Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;

interface SlaSimulatorProps {
  readonly reports: readonly Sent[];
  readonly onChange: (reports: readonly Sent[]) => void;
}

export function SlaSimulator({ reports, onChange }: SlaSimulatorProps) {
  const { t } = useLocale();
  const { log, publishedTenthsPpl, breaches } = replay(reports);
  const isShowing = (id: ScenarioId) => SCENARIOS[id] === reports;
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[22rem_1fr] lg:gap-14">
      <div className="space-y-8">
        <div>
          <h2 className="mb-3 text-lg font-semibold">{t("sla.presets")}</h2>
          <ul className="flex flex-wrap gap-2">
            {SCENARIO_IDS.map((id) => (
              <li key={id}>
                <button
                  type="button"
                  aria-pressed={isShowing(id)}
                  onClick={() => onChange(SCENARIOS[id])}
                  className="quiet aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-ground"
                >
                  {t(`sla.preset.${id}`)}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <Compose onSend={(sent) => onChange([...reports, sent])} />
      </div>
      <div>
        <dl className="grid grid-cols-2 gap-6" aria-live="polite">
          <div className="border-t-2 border-line pt-3">
            <dt className="text-ink-2">{t("sla.published")}</dt>
            <dd className="mt-3">
              {publishedTenthsPpl === null ? (
                <span className="text-3xl font-semibold">{t("sla.nothingPublished")}</span>
              ) : (
                <PumpPrice tenths={publishedTenthsPpl} className="text-6xl" />
              )}
            </dd>
          </div>
          <div className="border-t-2 border-line pt-3">
            <dt className="text-ink-2">{t("sla.breaches")}</dt>
            <dd className={`mt-3 font-mono text-6xl font-semibold leading-none ${breaches > 0 ? "text-danger" : ""}`}>
              {breaches}
            </dd>
          </div>
        </dl>
        <div className="mt-10 flex items-baseline justify-between gap-4">
          <h2 className="text-lg font-semibold">{t("sla.log")}</h2>
          <button type="button" onClick={() => onChange([])} className="quiet" disabled={reports.length === 0}>
            {t("sla.reset")}
          </button>
        </div>
        {log.length === 0 ? (
          <p className="mt-4 text-ink-2">{t("sla.empty")}</p>
        ) : (
          <ol className="mt-4 space-y-3">
            {log.map((judged, index) => (
              <Report key={index} judged={judged} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function Compose({ onSend }: { readonly onSend: (sent: Sent) => void }) {
  const { t } = useLocale();
  const [price, setPrice] = useState("142.7");
  const [pumpChangedMin, setPumpChanged] = useState(0);
  const [stampedMin, setStamped] = useState(1);
  const [receivedMin, setReceived] = useState(20);
  const priceTenthsPpl = readTenths(price);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (priceTenthsPpl !== null) onSend({ priceTenthsPpl, pumpChangedMin, stampedMin, receivedMin });
  }

  return (
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-line bg-raised p-5 sm:p-6">
      <h2 className="text-lg font-semibold">{t("sla.compose")}</h2>
      <Field
        label={t("sla.price")}
        inputMode="decimal"
        autoComplete="off"
        maxLength={6}
        value={price}
        error={priceTenthsPpl === null ? t("sla.priceInvalid") : undefined}
        onChange={(event) => setPrice(event.currentTarget.value)}
      />
      <Minute label={t("sla.changed")} value={pumpChangedMin} onSet={setPumpChanged} />
      <Minute label={t("sla.stamped")} value={stampedMin} onSet={setStamped} />
      <Minute label={t("sla.received")} value={receivedMin} onSet={setReceived} />
      <button type="submit" className="action w-full">
        {t("sla.send")}
      </button>
    </form>
  );
}

interface MinuteProps {
  readonly label: string;
  readonly value: number;
  readonly onSet: (minutes: number) => void;
}

function Minute({ label, value, onSet }: MinuteProps) {
  return (
    <label className="block">
      <span className="flex justify-between gap-4 font-medium">
        {label}
        <span className="font-mono" aria-hidden="true">
          {clock(value)}
        </span>
      </span>
      <input
        type="range"
        min={0}
        max={LATEST_MINUTE}
        step={1}
        value={value}
        aria-valuetext={clock(value)}
        onChange={(event) => onSet(event.currentTarget.valueAsNumber)}
        className="mt-1 h-8 w-full accent-accent"
      />
    </label>
  );
}

function Report({ judged: { sent, outcome } }: { readonly judged: Judged }) {
  const { t } = useLocale();
  const isRefused = outcome.outcome === "refused";
  const lateMinutes = "lateMinutes" in outcome ? outcome.lateMinutes : null;
  return (
    <li className="rounded-2xl border border-line bg-raised p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="font-mono text-2xl font-semibold">{pplText(sent.priceTenthsPpl)}p</p>
        <p className={`font-semibold ${isRefused ? "text-danger" : ""}`}>
          {t(`sla.outcome.${outcome.outcome}`)}
          {isRefused ? `: ${t(`sla.refusal.${outcome.code}`)}` : ""}
        </p>
      </div>
      <Timeline sent={sent} />
      {"lateMinutes" in outcome ? (
        <p className={`mt-3 font-medium ${lateMinutes === null ? "text-accent" : "text-danger"}`}>
          {lateMinutes === null ? t("sla.inTime") : t("sla.late", { minutes: lateMinutes })}
        </p>
      ) : null}
    </li>
  );
}

/** The three moments of a report against the 30 minute limit. The list below the bar says the same in words. */
function Timeline({ sent }: { readonly sent: Sent }) {
  const { t } = useLocale();
  const { pumpChangedMin, stampedMin, receivedMin } = sent;
  const end = Math.max(pumpChangedMin + LIMIT_MINUTES, stampedMin, receivedMin) + 5;
  const at = (minutes: number) => `${((minutes - pumpChangedMin) * 100) / (end - pumpChangedMin)}%`;
  const isOver = receivedMin - pumpChangedMin > LIMIT_MINUTES;
  return (
    <>
      <div aria-hidden="true" className="relative mx-1 mt-4 h-6">
        <span className="absolute inset-x-0 top-2.5 h-1 rounded-full bg-line" />
        <span
          className={`absolute left-0 top-2.5 h-1 rounded-full ${isOver ? "bg-danger" : "bg-accent"}`}
          style={{ width: receivedMin >= pumpChangedMin ? at(receivedMin) : 0 }}
        />
        <span
          className="absolute top-0 h-6 border-l-2 border-dashed border-ink"
          style={{ left: at(pumpChangedMin + LIMIT_MINUTES) }}
        />
      </div>
      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {(
          [
            ["sla.changed", pumpChangedMin],
            ["sla.stamped", stampedMin],
            ["sla.limit", pumpChangedMin + LIMIT_MINUTES],
            ["sla.received", receivedMin],
          ] as const
        ).map(([label, minutes]) => (
          <div key={label} className="flex gap-2">
            <dt className="text-ink-2">{t(label)}</dt>
            <dd className="font-mono font-medium">{clock(minutes)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
