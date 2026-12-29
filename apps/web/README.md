# Web

The public site, in English and Welsh. Built with TanStack Start and Tailwind v4, and served by one Worker.

| Page | Shows |
|---|---|
| `/` | the cheapest fill-up once the drive is counted, motorway against supermarket prices, and the hosting receipt |
| `/traders` | what the registry decides about a price report, and that report as Fuel Finder API v1.3 carries it |
| `/proof` | the simulation suites with bugs to switch on, and the architecture graph with boundaries to loosen |

## Run it

```bash
cd apps/web
bunx cf dev
```

This starts all five Workers together. The price index starts empty, so ask the ingest Worker to read the public retailer feeds once, at the address `cf dev` prints:

```bash
curl -X POST "http://localhost:5173/cdn-cgi/local/explorer/api/local/scheduled?worker=open-fuel-finder-feed-ingest" \
  -H "content-type: application/json" -d '{"cron":"*/15 * * * *"}'
```

`cf` needs Node.js as well as Bun.

## Data

The browser calls `/api/fuel/nearby`, `/api/fuel/along-route` and `/api/fuel/spreads` on this Worker, which makes one call to the [gateway](../gateway/README.md) for each and checks the answer. If the gateway fails, the page says prices are unavailable. It never shows stored or sample prices instead.

The free retailer feeds do not say which forecourts are on motorways, so without Fuel Finder credentials the motorway column reads "No data". See [feed-ingest](../feed-ingest/README.md#sources).

`/traders` and `/proof` send nothing anywhere. They run the aggregator's own rules, the suites in [`packages/fuel-twins`](../../packages/fuel-twins) and Pragma's checker in the browser.

## Adding words

Every string is in [`src/i18n/en.ts`](src/i18n/en.ts) and [`src/i18n/cy.ts`](src/i18n/cy.ts). A string missing from the Welsh fails the type check. Corrections to the Welsh are very welcome.

The language is in the address (`?lang=cy-GB`), so a shared link keeps it.

## Accessibility

`bun test` checks every page in both languages with axe, and works out the contrast of the text, control and focus colours in [`src/styles/app.css`](src/styles/app.css). The aim is WCAG 2.2 AA.
