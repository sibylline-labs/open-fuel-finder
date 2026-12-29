# Design System — Open Fuel Finder

Shares the Sibylline public-infrastructure design language (`open-gbr` / Sigil): warm paper ground, crisp ink typography, one lime primary CTA, forest-green semantic savings/freshness accents, deep teal/night registers for CMA compliance & DST proof bands, and strict WCAG 2.2 AA contrast across English (`en-GB`) and Welsh (`cy-GB`).

## Palette Tokens

| Token | Value | Role |
|---|---|---|
| `--color-paper` | `#f5f2ee` | Default page ground |
| `--color-paper-2` | `#f0ede8` | Sunken band / table header |
| `--color-bone` | `#ede6d9` | Subtle warm container |
| `--color-sheet` | `#fdfcfb` | Elevated card / station surface |
| `--color-ink` | `#0a0a0a` | Primary typography |
| `--color-ink-2` | `rgb(10 10 10 / 0.72)` | Secondary body copy |
| `--color-lime` | `#8bc540` | Primary CTA surface (`#0a0a0a` ink) |
| `--color-forest` | `#1a6b3c` | Fresh (<30m SLA) / cheapest pump / focus ring |
| `--color-forest-deep` | `#124a2a` | Hover / active accent |
| `--color-teal` | `#0d2e2b` | Dark focal band (DST Seed Lab, Pragma graph, £20/mo vs £3.6m receipt) |
| `--color-night` | `#0e1116` | JSON API v1.3 / CMA audit inspector |
| `--color-coral` | `#ff7b54` | Motorway gouge alert / >30m SLA breach |
| `--color-danger` | `#b92d1b` | Error / rejected submission |

## Typography

* **Display / Headings:** `"Playfair Display"`, Georgia, serif (`-0.02em` to `-0.03em` tracking)
* **UI / Body:** `"DM Sans"`, system sans (`tabular-nums` for all `ppl` pump prices, distances, and detour savings)
* **Wire / API / Audit:** `"JetBrains Mono"`, monospace
