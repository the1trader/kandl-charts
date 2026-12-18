import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BarAggregator, isSaneBar } from "../services/barAggregator.ts";
import { SqliteStore } from "../store/sqliteStore.ts";

const dirs: string[] = [];
function makeAgg(): BarAggregator {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kandl-integrity-"));
  dirs.push(dir);
  return new BarAggregator(new SqliteStore(dir), "ny_close");
}
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

const now = Date.now();
const tick = (bid: number, ask: number, ts: number) => ({
  symbol: "XAUUSD",
  bid,
  ask,
  timestamp: ts,
});

describe("feed integrity filter", () => {
  it("drops zero/negative/NaN/crossed/absurd-spread ticks, quote untouched", () => {
    const agg = makeAgg();
    agg.onTick(tick(3671, 3671.2, now));
    for (const bad of [
      tick(0, 0, now + 1000),
      tick(-5, -4, now + 1000),
      tick(Number.NaN, 3671, now + 1000),
      tick(3672, 3671, now + 1000), // crossed
      tick(3000, 4000, now + 1000), // absurd spread
    ]) {
      expect(agg.onTick(bad)).toEqual([]);
    }
    expect(agg.getQuote("XAUUSD")?.bid).toBe(3671);
    expect(agg.getDroppedTickCount()).toBe(5);
    agg.close();
  });

  it("drops far-future timestamp (poisoning) and replayed old ticks", () => {
    const agg = makeAgg();
    agg.onTick(tick(3671, 3671.2, now));
    expect(agg.onTick(tick(3671, 3671.2, now + 3_600_000))).toEqual([]);
    expect(agg.onTick(tick(3600, 3600.2, now - 60_000))).toEqual([]);
    // real tick after poison attempt still forms candles
    const updates = agg.onTick(tick(3672, 3672.2, now + 1000));
    expect(updates.length).toBeGreaterThan(0);
    agg.close();
  });

  it("single >10% bad print dropped; 3 confirming ticks accept regime change", () => {
    const agg = makeAgg();
    agg.onTick(tick(3671, 3671.2, now));
    expect(agg.onTick(tick(367.1, 367.3, now + 1000))).toEqual([]); // decimal shift
    expect(agg.getQuote("XAUUSD")?.bid).toBe(3671);
    // market returns to normal: pending cleared, normal tick accepted
    expect(agg.onTick(tick(3671.5, 3671.7, now + 2000)).length).toBeGreaterThan(0);
    // genuine repricing: 3 ticks at new level, third accepted
    expect(agg.onTick(tick(3200, 3200.2, now + 3000))).toEqual([]);
    expect(agg.onTick(tick(3201, 3201.2, now + 4000))).toEqual([]);
    expect(agg.onTick(tick(3202, 3202.2, now + 5000)).length).toBeGreaterThan(0);
    expect(agg.getQuote("XAUUSD")?.bid).toBe(3202);
    agg.close();
  });

  it("news spike under threshold passes tick by tick (2% XAU move)", () => {
    const agg = makeAgg();
    agg.onTick(tick(3671, 3671.2, now));
    let price = 3671;
    for (let i = 1; i <= 20; i++) {
      price *= 1.001; // +0.1% per tick, ~2% total
      expect(agg.onTick(tick(price, price + 0.2, now + i * 500)).length).toBeGreaterThan(0);
    }
    agg.close();
  });

  it("gap reopen after >1h silence accepts large jump immediately", () => {
    const agg = makeAgg();
    const t0 = now - 3 * 86_400_000;
    agg.onTick(tick(3671, 3671.2, t0));
    const updates = agg.onTick(tick(3200, 3200.2, t0 + 2 * 86_400_000));
    expect(updates.length).toBeGreaterThan(0);
    agg.close();
  });

  it("insane history/exchange bars filtered, sane bars kept", () => {
    const agg = makeAgg();
    const good = { time: 1_700_000_040, open: 3671, high: 3675, low: 3670, close: 3674, volume: 10 };
    expect(isSaneBar(good)).toBe(true);
    expect(isSaneBar({ ...good, high: 3600 })).toBe(false);
    expect(isSaneBar({ ...good, close: 0 })).toBe(false);
    expect(isSaneBar({ ...good, low: Number.NaN })).toBe(false);
    expect(agg.onExchange1mBar("BTCUSDT", { ...good, high: 1 })).toEqual([]);
    agg.ingestHistory("XAUUSD", "1m", [good, { ...good, time: good.time + 60, close: -1 }]);
    agg.flush();
    expect(agg.getActiveCandle("XAUUSD", "1m")?.close).toBe(3674);
    agg.close();
  });
});
