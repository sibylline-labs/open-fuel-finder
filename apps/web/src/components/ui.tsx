import { useId, type ComponentProps, type ReactNode } from "react";
import { pplText } from "../format.ts";

/** A pump price the way a forecourt sign shows it, with the tenth raised. */
export function PumpPrice({ tenths, className = "" }: { readonly tenths: number; readonly className?: string }) {
  const [whole, tenth] = pplText(tenths).split(".");
  return (
    <span className={`inline-flex items-start font-mono font-semibold leading-none tracking-tight ${className}`}>
      <span className="sr-only">{pplText(tenths)}p</span>
      <span aria-hidden="true">{whole}</span>
      <span aria-hidden="true" className="ml-[0.08em] text-[0.5em] leading-[1.1]">
        .{tenth}
      </span>
    </span>
  );
}

interface FieldProps extends ComponentProps<"input"> {
  readonly label: string;
  readonly hint?: string;
  readonly error?: string | undefined;
}

export function Field({ label, hint, error, ...input }: FieldProps) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {label}
      </label>
      <input
        id={id}
        className="control"
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${id}-note` : undefined}
        {...input}
      />
      {note ? (
        <p id={`${id}-note`} className={`mt-1.5 text-sm ${error ? "font-medium text-danger" : "text-ink-2"}`}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

interface SelectFieldProps<V extends string> extends Omit<ComponentProps<"select">, "onChange" | "value"> {
  readonly label: string;
  readonly options: readonly { readonly value: V; readonly label: string }[];
  readonly value?: V;
  readonly onPick?: (value: V) => void;
}

export function SelectField<V extends string>({ label, options, onPick, ...select }: SelectFieldProps<V>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {label}
      </label>
      <select
        id={id}
        className="control"
        {...select}
        {...(onPick && { onChange: (event) => onPick(event.currentTarget.value as V) })}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface ChoicesProps<V extends string> {
  readonly legend: string;
  readonly options: readonly { readonly value: V; readonly label: string }[];
  readonly value: V;
  readonly onPick: (value: V) => void;
  readonly className?: string;
}

/** One choice from a few, as native radio buttons. */
export function Choices<V extends string>({ legend, options, value, onPick, className = "" }: ChoicesProps<V>) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-2 font-medium">{legend}</legend>
      <div className={className}>
        {options.map((option) => (
          <label key={option.value} className="choice">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onPick(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Heading({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="max-w-3xl">
      <h2 className="font-display text-title font-medium">{title}</h2>
      <p className="mt-4 text-lead text-ink-2">{children}</p>
    </div>
  );
}
