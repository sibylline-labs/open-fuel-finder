import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocale } from "../i18n/index.tsx";
import { MAX_SEEDS, runLab, SUITES, type LabProgress, type SuiteId, type TwinBug } from "../lab/seed-lab.ts";
import { Choices, Field, SelectField } from "./ui.tsx";

interface Run extends LabProgress {
  readonly seeds: number;
  readonly hasBug: boolean;
  readonly isStopped: boolean;
}

function readCount(typed: string, max: number): number | null {
  const value = /^\d{1,9}$/.test(typed.trim()) ? Number(typed) : 0;
  return value >= 1 && value <= max ? value : null;
}

const MAX_FIRST_SEED = 1_000_000;

export function SeedLab() {
  const { t } = useLocale();
  const [suite, setSuite] = useState<SuiteId>("mft-monotonic-price-timestamps");
  const [bug, setBug] = useState<TwinBug | "none">("none");
  const [firstSeed, setFirstSeed] = useState("1");
  const [seeds, setSeeds] = useState("1000");
  const [run, setRun] = useState<Run | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const first = readCount(firstSeed, MAX_FIRST_SEED);
  const count = readCount(seeds, MAX_SEEDS);
  const isRunning = run !== null && !run.isDone && !run.isStopped;
  const bugs = SUITES.find(({ id }) => id === suite)?.bugs ?? [];

  function clear() {
    clearTimeout(timer.current);
    setRun(null);
  }

  function start(event: FormEvent) {
    event.preventDefault();
    if (first === null || count === null) return;
    clearTimeout(timer.current);
    const lab = runLab({ suite, bug: bug === "none" ? null : bug, firstSeed: first, seeds: count });
    const advance = () => {
      const { value, done } = lab.next();
      if (done) return;
      setRun({ ...value, seeds: count, hasBug: bug !== "none", isStopped: false });
      if (!value.isDone) timer.current = setTimeout(advance);
    };
    advance();
  }

  function stop() {
    clearTimeout(timer.current);
    setRun((current) => current && { ...current, isStopped: true });
  }

  return (
    <div className="grid items-start gap-10 lg:grid-cols-[1fr_1.1fr] lg:gap-14">
      <form onSubmit={start} className="space-y-6">
        <Choices
          legend={t("lab.suite")}
          options={SUITES.map(({ id }) => ({ value: id, label: t(`suite.${id}`) }))}
          value={suite}
          onPick={(id) => {
            clear();
            setSuite(id);
            setBug("none");
          }}
          className="space-y-2"
        />
        <SelectField<TwinBug | "none">
          label={t("lab.bug")}
          value={bug}
          options={[
            { value: "none", label: t("lab.bug.none") },
            ...bugs.map((id) => ({ value: id, label: t(`bug.${id}`) })),
          ]}
          onPick={(id) => {
            clear();
            setBug(id);
          }}
        />
        <div className="grid grid-cols-2 items-end gap-4">
          <Field
            label={t("lab.firstSeed")}
            inputMode="numeric"
            maxLength={7}
            value={firstSeed}
            aria-invalid={first === null || undefined}
            onChange={(event) => setFirstSeed(event.currentTarget.value)}
          />
          <Field
            label={t("lab.seeds")}
            inputMode="numeric"
            maxLength={4}
            value={seeds}
            aria-invalid={count === null || undefined}
            onChange={(event) => setSeeds(event.currentTarget.value)}
          />
        </div>
        {first === null || count === null ? (
          <p role="alert" className="font-medium text-danger">
            {t("lab.invalid", { max: MAX_SEEDS })}
          </p>
        ) : null}
        {isRunning ? (
          <button type="button" onClick={stop} className="quiet min-h-12 px-8">
            {t("lab.stop")}
          </button>
        ) : (
          <button type="submit" className="action px-8">
            {t("lab.run")}
          </button>
        )}
      </form>
      <Outcome run={run} isRunning={isRunning} />
    </div>
  );
}

function Outcome({ run, isRunning }: { readonly run: Run | null; readonly isRunning: boolean }) {
  const { t } = useLocale();
  if (run === null) return <p className="rounded-2xl bg-raised p-6 text-ink-2">{t("lab.idle")}</p>;
  const { seedsRun, seeds, durationMs, failure, hasBug, isStopped } = run;
  const summary = () => {
    if (failure) return t("lab.failed", { seed: failure.seed });
    if (isRunning) return t("lab.running", { done: seedsRun, total: seeds });
    if (isStopped) return t("lab.stopped", { count: seedsRun });
    return t(hasBug ? "lab.passedBug" : "lab.passed", { count: seedsRun });
  };
  return (
    <div className="rounded-2xl bg-raised p-5 sm:p-6">
      <progress className="sr-only" value={seedsRun} max={seeds} aria-label={t("lab.seeds")} />
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-line">
        <div
          className={`h-full ${failure ? "bg-danger" : "bg-accent"}`}
          style={{ width: failure ? "100%" : `${Math.floor((seedsRun * 100) / seeds)}%` }}
        />
      </div>
      {/* Announced when a run settles, not at every chunk. */}
      <p
        role={isRunning ? undefined : "status"}
        className={`mt-5 text-2xl font-semibold ${failure ? "text-danger" : isRunning ? "" : "text-accent"}`}
      >
        {summary()}
      </p>
      <p className="mt-1 font-mono text-sm text-ink-2">{t("lab.time", { ms: Math.round(durationMs) })}</p>
      {failure ? <Counterexample failure={failure} /> : null}
    </div>
  );
}

function Counterexample({ failure }: { readonly failure: NonNullable<LabProgress["failure"]> }) {
  const { t } = useLocale();
  const start = failure.trace[0]?.atMs ?? 0;
  return (
    <div className="mt-6 space-y-6 border-t border-line pt-6">
      <div>
        <h3 className="font-semibold">{t("lab.broke")}</h3>
        <p lang="en-GB" className="mt-1">
          {failure.detail}
        </p>
        <p className="mt-1 font-mono text-sm text-ink-2">{failure.invariantViolated}</p>
      </div>
      <div>
        <h3 className="font-semibold">{t("lab.steps")}</h3>
        <ol className="mt-2 space-y-1 font-mono text-sm">
          {failure.minimalSteps.map(({ step, actor, op, fault }) => (
            <li key={step}>
              {t("lab.step", { step, actor })}, {op}
              {fault ? `, ${fault}` : ""}
            </li>
          ))}
        </ol>
      </div>
      <details>
        <summary className="py-2.5 font-semibold">{t("lab.trace")}</summary>
        <ol className="mt-1 max-h-64 overflow-y-auto font-mono text-sm" tabIndex={0} aria-label={t("lab.trace")}>
          {failure.trace.map((event, index) => (
            <li key={index} className="grid grid-cols-[6.5rem_5rem_1fr] gap-2 border-b border-line py-1">
              <span>+{Math.round((event.atMs - start) / 1000)} s</span>
              <span>{event.kind}</span>
              <span>{"actor" in event ? String(event.actor) : ""}</span>
            </li>
          ))}
        </ol>
      </details>
      <p className="text-ink-2">{t("lab.repeat", { seed: failure.seed })}</p>
    </div>
  );
}
