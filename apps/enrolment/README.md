# Enrolment

Holds the motor fuel traders who may send prices, and what each one's [Mandates](https://docs.sibylline.group/mandate/) have spent. Only the [gateway](../gateway/README.md) can call it.

## Entrypoints

| Entrypoint | Method | Does |
|---|---|---|
| `AdmissionEntrypoint` | `find` | answers the trader enrolled with a passkey, or `null` |
| | `admit` | lets one signed request through, or says why not |
| `OperatorEntrypoint` | `enrol` | enrols a trader, or changes its client, passkey or site |
| | `changeForecourts` | adds and removes up to 500 forecourts each |
| | `remove` | removes a trader and its forecourts |

This Worker does not check who is asking. The gateway checks an access token before every call, and every signature before `admit`. Its README describes the [operator's routes](../gateway/README.md#enrolling-traders).

## Admission

`admit` refuses a request for the first of these that applies:

| `reason` | Why |
|---|---|
| `unknown_trader` | the trader was removed or changed since `find` |
| `forecourt_not_enrolled` | the trader does not hold one of the forecourts |
| `pop_replayed` | this trader's request with this `jti` was let through before |
| `exhausted` | a mandate in the chain has no uses left |

Otherwise it records the `jti` and charges one use to every mandate in the chain, from the one the passkey signed to the one that signed the request. So a trader's own limit holds however many tills it hands the mandate to. A refused request records and charges nothing.

## Data

One `TraderRegister` Durable Object holds the whole register, so a removal and a request always happen in one order. A `jti` and a use count are deleted an hour after the signature or mandate they guard expires. Removing a trader leaves both in place, so enrolling it again gives it no use back.

Local `workerd` has no Durable Object jurisdictions, so set `HERA_LOCAL_WORKERD=1` in development only.

## Deploying

Deploy this Worker before the gateway, which binds to it.
