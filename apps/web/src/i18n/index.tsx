import { createContext, useContext, type ReactNode } from "react";
import { cy } from "./cy.ts";
import { en, type MessageKey } from "./en.ts";

export type { MessageKey } from "./en.ts";

export const LOCALES = ["en-GB", "cy-GB"] as const;
export type Locale = (typeof LOCALES)[number];

const MESSAGES: Readonly<Record<Locale, Readonly<Record<MessageKey, string>>>> = { "en-GB": en, "cy-GB": cy };

export type Translate = (key: MessageKey, values?: Readonly<Record<string, string | number>>) => string;

export const translator =
  (locale: Locale): Translate =>
  (key, values = {}) =>
    MESSAGES[locale][key].replace(/\{(\w+)\}/g, (gap, name: string) => String(values[name] ?? gap));

/** The browser tab's title for a page. */
export function pageTitle(locale: Locale | undefined, key: MessageKey): string {
  const t = translator(locale ?? "en-GB");
  return `${t(key)} · ${t("site.name")}`;
}

const LocaleContext = createContext<Locale>("en-GB");

export function LocaleProvider({ locale, children }: { readonly locale: Locale; readonly children: ReactNode }) {
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useLocale(): { readonly locale: Locale; readonly t: Translate } {
  const locale = useContext(LocaleContext);
  return { locale, t: translator(locale) };
}
