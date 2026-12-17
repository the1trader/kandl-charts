import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  BAR_REPLAY_IDLE,
  findReplayStartIndex,
  replayIntervalMs,
  seekBarReplay,
  sliceReplayCandles,
  startBarReplay,
  stepBarReplay,
} from "@/pages/trading/barReplay";
import { BarReplayBar } from "@/pages/trading/BarReplayBar";
import { formatPositionPnlLabel } from "@/pages/trading/positionPnlLabel";

const CANDLES = Array.from({ length: 10 }, (_, i) => ({
  time: 1_700_000_000 + i * 900,
  open: 100 + i,
  high: 101 + i,
  low: 99 + i,
  close: 100.5 + i,
  volume: 1,
}));

describe("bar replay logic", () => {
  it("starts at the clicked bar (nearest by time)", () => {
    expect(findReplayStartIndex(CANDLES, CANDLES[4]!.time + 100)).toBe(4);
    expect(findReplayStartIndex(CANDLES, CANDLES[0]!.time - 99999)).toBe(0);
    expect(findReplayStartIndex(CANDLES, CANDLES[9]!.time + 99999)).toBe(9);
    expect(findReplayStartIndex([], 123)).toBe(-1);
  });

  it("handles millisecond candle timestamps", () => {
    const ms = CANDLES.map((c) => ({ ...c, time: c.time * 1000 }));
    expect(findReplayStartIndex(ms, CANDLES[3]!.time)).toBe(3);
  });

  it("slices candles to the cursor only while active", () => {
    const active = startBarReplay(BAR_REPLAY_IDLE, CANDLES, CANDLES[2]!.time);
    expect(active.status).toBe("active");
    expect(sliceReplayCandles(CANDLES, active)).toHaveLength(3);
    expect(sliceReplayCandles(CANDLES, BAR_REPLAY_IDLE)).toHaveLength(10);
    expect(sliceReplayCandles(CANDLES, { ...BAR_REPLAY_IDLE, status: "armed" })).toHaveLength(10);
  });

  it("steps, seeks, clamps, and pauses at the last bar", () => {
    let s = startBarReplay(BAR_REPLAY_IDLE, CANDLES, CANDLES[8]!.time);
    s = { ...s, playing: true };
    s = stepBarReplay(s, CANDLES.length, 1);
    expect(s.index).toBe(9);
    expect(s.playing).toBe(false);
    s = stepBarReplay(s, CANDLES.length, 5);
    expect(s.index).toBe(9);
    s = seekBarReplay(s, CANDLES.length, -3);
    expect(s.index).toBe(0);
    s = stepBarReplay(s, CANDLES.length, -1);
    expect(s.index).toBe(0);
  });

  it("maps speed to interval", () => {
    expect(replayIntervalMs(1)).toBe(1000);
    expect(replayIntervalMs(2)).toBe(500);
    expect(replayIntervalMs(0.5)).toBe(2000);
    expect(replayIntervalMs(0)).toBe(1000);
  });
});

describe("BarReplayBar", () => {
  it("prompts to click a bar while armed", () => {
    render(
      <BarReplayBar
        state={{ ...BAR_REPLAY_IDLE, status: "armed" }}
        totalBars={10}
        currentBarLabel=""
        onTogglePlay={vi.fn()}
        onStep={vi.fn()}
        onSeek={vi.fn()}
        onSpeed={vi.fn()}
        onExit={vi.fn()}
      />,
    );
    expect(screen.getByText(/click a bar to start/i)).toBeInTheDocument();
  });

  it("play/step/speed/exit controls fire", async () => {
    const user = userEvent.setup();
    const onTogglePlay = vi.fn();
    const onStep = vi.fn();
    const onSpeed = vi.fn();
    const onExit = vi.fn();
    render(
      <BarReplayBar
        state={{ status: "active", index: 4, playing: false, speed: 1 }}
        totalBars={10}
        currentBarLabel="Dec 17, 14:30"
        onTogglePlay={onTogglePlay}
        onStep={onStep}
        onSeek={vi.fn()}
        onSpeed={onSpeed}
        onExit={onExit}
      />,
    );
    expect(screen.getByText("5/10")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Play replay" }));
    expect(onTogglePlay).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Step forward one bar" }));
    expect(onStep).toHaveBeenCalledWith(1);
    await user.click(screen.getByRole("button", { name: "Replay speed 5x" }));
    expect(onSpeed).toHaveBeenCalledWith(5);
    await user.click(screen.getByRole("button", { name: "Exit bar replay" }));
    expect(onExit).toHaveBeenCalledOnce();
  });
});

describe("position PnL label modes (Trading settings)", () => {
  const base = {
    side: "LONG",
    entryPrice: 2000,
    targetPrice: 2010,
    quantity: 0.1,
    contractSize: 100,
    pipDigits: 2,
  };
  it("money mode", () => {
    expect(formatPositionPnlLabel({ ...base, mode: "money" })).toBe("+$100.00");
  });
  it("percent mode", () => {
    expect(formatPositionPnlLabel({ ...base, mode: "percent" })).toBe("+0.50%");
  });
  it("pips mode (2-digit gold: pip = 0.01)", () => {
    expect(formatPositionPnlLabel({ ...base, mode: "pips" })).toBe("+1000.0 pips");
  });
  it("short losing trade is negative in every mode", () => {
    const short = { ...base, side: "SHORT" };
    expect(formatPositionPnlLabel({ ...short, mode: "money" })).toBe("-$100.00");
    expect(formatPositionPnlLabel({ ...short, mode: "percent" })).toBe("-0.50%");
  });
});

import { formatTabTitle, tabPriceDigits } from "@/pages/trading/tabTitle";

describe("browser tab title (TradingView-style)", () => {
  it("symbol, price, arrow, signed day change, brand", () => {
    expect(
      formatTabTitle({ symbol: "XAUUSD", price: 3671.31, prevDayClose: 3658.14, pipDigits: 3 }),
    ).toBe("XAUUSD 3,671.31 ▲ +0.36% Kandl Charts");
    expect(
      formatTabTitle({ symbol: "EURUSD", price: 1.07022, prevDayClose: 1.06649, pipDigits: 5 }),
    ).toBe("EURUSD 1.07022 ▲ +0.35% Kandl Charts");
  });
  it("down move and trailing-zero trim", () => {
    expect(
      formatTabTitle({ symbol: "US500", price: 7138.5, prevDayClose: 7306.9, pipDigits: 2 }),
    ).toBe("US500 7,138.5 ▼ -2.3% Kandl Charts");
  });
  it("no price / no prev close fallbacks", () => {
    expect(formatTabTitle({ symbol: "BTCUSD", price: null, prevDayClose: null, pipDigits: 2 })).toBe(
      "BTCUSD · Kandl Charts",
    );
    expect(
      formatTabTitle({ symbol: "BTCUSD", price: 63700.81, prevDayClose: null, pipDigits: 2 }),
    ).toBe("BTCUSD 63,700.81 Kandl Charts");
  });
  it("display digits per instrument", () => {
    expect(tabPriceDigits("XAUUSD", 3)).toBe(2);
    expect(tabPriceDigits("EURUSD", 5)).toBe(5);
    expect(tabPriceDigits("USDJPY", 3)).toBe(3);
    expect(tabPriceDigits("US500", 2)).toBe(1);
  });
});
