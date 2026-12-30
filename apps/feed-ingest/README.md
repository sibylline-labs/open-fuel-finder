# feed-ingest

Polls UK pump prices every 15 minutes and publishes an event to the `fuel-events` queue when one moves by more than 2.0p per litre, or was reported to Fuel Finder more than 30 minutes after the pump changed.

## Sources

| Deployment | Reads |
|---|---|
| No credentials (default) | The open JSON feeds Asda, Esso and SGN Retail publish under the CMA interim road-fuel scheme |
| `FUEL_FINDER_CLIENT_ID` and `FUEL_FINDER_CLIENT_SECRET` set | The statutory UK Fuel Finder API v1.3, which covers every forecourt, in place of the open feeds |

Setting only one of the two credentials logs `feed.credentials_incomplete` and keeps reading the open feeds.

The open feeds do not say when a pump changed, so only the statutory source can raise a breach. A feed last published more than 72 hours ago is refused: abandoned feeds keep answering `200` with old prices.

## Search

Each poll sends its stations to the [search](../search/README.md) index and removes the ones the statutory station list marks closed. If that fails, events are still recorded and the poll cursor is held, so the next poll covers the same window. A moved or reopened forecourt gets its unchanged prices back at the next daily baseline.

The open feeds carry no closure flag, so a forecourt leaves search once no feed copy published in the last 72 hours has listed it. This also applies when a whole feed stops publishing. With Fuel Finder credentials set, every open-feed station is removed after the first poll that puts the statutory station list into search.

## Events

Both kinds are defined in [`src/events.ts`](src/events.ts). Delivery is at least once, so deduplicate on `eventId`. The first price seen for a forecourt and grade raises nothing.

## State

`FeedLedger` is a Durable Object per source, pinned to US jurisdiction. It commits new prices, the events they raise and the poll cursor in one transaction, and an outbox delivers the events. Local `workerd` does not implement jurisdictions, so set `HERA_LOCAL_WORKERD=1` when running there.

## Attribution

Prices belong to their publishers and are used under the terms in [`NOTICE.md`](../../NOTICE.md). Feed URLs are listed in [`retailer-feeds.ts`](../../packages/fuel-core/src/retailer-feeds.ts).
