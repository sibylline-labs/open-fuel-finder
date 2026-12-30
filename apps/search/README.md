# Search

Finds the pump that costs least once the fuel burned getting there is counted, and compares motorway prices with supermarket ones.

## Routes

`SearchEntrypoint.handle` serves these over a service binding. Call it with `Hera.httpRpcClient`.

| Route | Query |
|---|---|
| `GET /v1/fuel/nearby` | `near`, `fuel`, `radiusMiles` (1 to 25, default 5) |
| `GET /v1/fuel/along-route` | `from`, `to`, `fuel`, `corridorMiles` (1 to 10, default 2) |
| `GET /v1/fuel/spreads` | `fuel`, `litres` (default 55), `region` |

- `near`, `from` and `to` take a postcode (`CF10 1EP`), a postcode district (`CF10`) or `latitude,longitude`. A postcode is placed at the centre of its district.
- The first two routes also take `litres` (default 40), `mpg` (default 40) or `l100km`, and `limit` (default 10).
- `baseline` is the station needing the least driving. `netSavingPence` is what a station saves against it after the drive, and is negative when the trip loses money. `falseEconomy` marks a pump that is cheaper but costs more overall.
- Driving distance is estimated as 1.3 times the straight line. A route is a straight line between its ends.
- In spreads, a median is `null` when no station of that kind is known.

## Adding stations

`IndexEntrypoint.index` takes up to 500 stations a call. A price is replaced only by a newer one, so a batch can be sent again safely. A station whose location moved is taken out of its old map tile and region.

`IndexEntrypoint.remove` takes up to 500 station ids a call and takes those stations out of every search and spread. Use it for stations a feed reports closed.

`IndexEntrypoint.retireOpenFeed` takes `lastSeenBeforeMs` and removes the open-feed stations (ids of the form `<feed>:<site_id>`) not published since then, or every one of them when it is `null`. Statutory stations are never retired this way.

## Data

Each station is held by a `SpatialTileIndex` Durable Object for its half-degree map tile, and by another for its region. Directory objects record which two, so it can be moved or removed. Postcode district centres come from [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Local `workerd` has no Durable Object jurisdictions, so set `HERA_LOCAL_WORKERD=1` in development only.
