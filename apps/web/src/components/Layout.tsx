import { Link, useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { wholePoundsText } from "../format.ts";
import { useLocale, type Locale } from "../i18n/index.tsx";
import { HOSTING_MONTH_PENCE, TENDER_TOTAL_PENCE } from "../receipt.ts";

export const REPOSITORY = "https://github.com/sibylline-labs/open-fuel-finder";

const LANGUAGES: readonly { readonly locale: Locale; readonly name: string }[] = [
  { locale: "en-GB", name: "English" },
  { locale: "cy-GB", name: "Cymraeg" },
];

function Languages() {
  const { locale, t } = useLocale();
  const { pathname } = useLocation();
  return (
    <nav aria-label={t("nav.language")} className="-mx-2 flex gap-1">
      {LANGUAGES.map((language) => (
        <Link
          key={language.locale}
          to={pathname}
          search={(search: object) => ({ ...search, lang: language.locale })}
          lang={language.locale}
          hrefLang={language.locale}
          aria-current={language.locale === locale ? "true" : undefined}
          className="inline-flex min-h-11 items-center px-2 underline-offset-4 hover:underline aria-[current]:font-semibold aria-[current]:underline"
        >
          {language.name}
        </Link>
      ))}
    </nav>
  );
}

function Header() {
  const { t } = useLocale();
  const links = [
    { to: "/", label: t("nav.find") },
    { to: "/traders", label: t("nav.traders") },
    { to: "/proof", label: t("nav.proof") },
  ] as const;
  return (
    <header className="border-b border-line">
      <div className="wrap flex flex-wrap items-center justify-between gap-x-8 gap-y-1 py-3">
        <Link to="/" className="flex min-h-11 items-center gap-3">
          <svg aria-hidden="true" viewBox="0 0 32 32" className="size-9">
            <rect width="32" height="32" rx="7" fill="#0d2e2b" />
            <path d="M16 5.5c4.6 5.6 7 9.2 7 12.7a7 7 0 0 1-14 0c0-3.5 2.4-7.1 7-12.7Z" fill="#8bc540" />
            <path d="M12.5 18.5h7" stroke="#0d2e2b" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
          <span className="font-display text-xl font-semibold">{t("site.name")}</span>
        </Link>
        <nav aria-label={t("nav.label")} className="order-last flex w-full flex-wrap gap-x-5 sm:order-none sm:w-auto">
          {links.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              activeOptions={{ exact: true, includeSearch: false }}
              activeProps={{ className: "font-semibold underline decoration-2" }}
              className="inline-flex min-h-11 items-center underline-offset-8 hover:underline"
            >
              {link.label}
            </Link>
          ))}
        </nav>
        <Languages />
      </div>
    </header>
  );
}

function ReceiptBanner() {
  const { t } = useLocale();
  return (
    <aside aria-label={t("receipt.title")} className="reg-teal">
      <div className="wrap flex flex-wrap items-center gap-x-6 gap-y-1 py-2.5">
        <p className="font-mono font-medium">
          <span className="text-accent">{t("banner.host", { price: wholePoundsText(HOSTING_MONTH_PENCE) })}</span>
          <span aria-hidden="true" className="mx-3 text-ink-2">
            /
          </span>
          <span>{t("banner.tender", { price: wholePoundsText(TENDER_TOTAL_PENCE) })}</span>
        </p>
        <Link to="/" hash="receipt" className="inline-flex min-h-6 items-center underline underline-offset-4">
          {t("banner.link")}
        </Link>
      </div>
    </aside>
  );
}

function Footer() {
  const { t } = useLocale();
  const links = [
    { href: REPOSITORY, label: t("footer.source") },
    { href: `${REPOSITORY}/blob/main/NOTICE.md`, label: t("footer.notice") },
    { href: "https://docs.sibylline.group/hera/", label: t("footer.hera") },
    { href: "https://docs.sibylline.group/pragma/", label: t("footer.pragma") },
  ];
  return (
    <footer className="border-t border-line py-12">
      <div className="wrap grid gap-8 md:grid-cols-[2fr_1fr]">
        <div className="max-w-2xl space-y-3 text-ink-2">
          <p>{t("footer.prices")}</p>
          <p>{t("footer.independent")}</p>
        </div>
        <ul>
          {links.map(({ href, label }) => (
            <li key={href}>
              <a href={href} className="inline-flex min-h-9 items-center underline underline-offset-4">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </footer>
  );
}

export function Layout({ children }: { readonly children: ReactNode }) {
  const { t } = useLocale();
  return (
    <>
      <a
        href="#main"
        className="sr-only z-10 rounded-full bg-lime px-5 py-3 font-semibold text-[#0a0a0a] focus:not-sr-only focus:fixed focus:left-4 focus:top-3"
      >
        {t("nav.skip")}
      </a>
      <ReceiptBanner />
      <Header />
      <main id="main" tabIndex={-1} className="outline-none">
        {children}
      </main>
      <Footer />
    </>
  );
}
