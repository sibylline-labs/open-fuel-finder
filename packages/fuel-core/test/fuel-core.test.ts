import { describe, expect, test } from "bun:test";
import { fillCostPence, formatFuelFinderWire, isSlaBreached, parseFuelFinderPrice, pence, tenthsPpl } from "../src/index.ts";

describe("fuel-core UK statutory price codec & SLA", () => {
  // admits: pins UK Fuel Finder API v1.3 integer tenths-of-a-penny parsing, wire formatting, and integer fill math; no static rung verifies fixed-format decimal wire round-trips
  test("round-trips UK Fuel Finder API v1.3 wire format without floating-point drift", () => {
    const parsed = parseFuelFinderPrice("0142.7000");
    expect(parsed).toBe(tenthsPpl(1427));
    expect(formatFuelFinderWire(parsed)).toBe("0142.7000");
    expect(fillCostPence(parsed, 50)).toBe(pence(7135));
  });

  // admits: pins the Motor Fuel Price (Open Data) Regulations 2025 exact 30-minute boundary condition (<=30m compliant, 30m+1ms breached)
  test("enforces the Motor Fuel Price (Open Data) Regulations 2025 30-minute SLA", () => {
    const changed = Date.UTC(2026, 11, 29, 10, 0, 0);
    expect(isSlaBreached(changed, changed + 30 * 60 * 1000)).toBe(false);
    expect(isSlaBreached(changed, changed + 30 * 60 * 1000 + 1)).toBe(true);
  });
});
