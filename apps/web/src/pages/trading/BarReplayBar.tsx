import { Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import { BAR_REPLAY_SPEEDS, type BarReplayState } from "./barReplay.ts";

/**
 * TradingView-style Bar Replay control bar, floating bottom-center of the
 * chart. Armed: prompt to click a bar. Active: play/pause, step, speed,
 * scrub, exit. Purely presentational — state lives in TradingPage.
 */
export function BarReplayBar({
  state,
  totalBars,
  currentBarLabel,
  onTogglePlay,
  onStep,
  onSeek,
  onSpeed,
  onExit,
  onPickIndex,
}: {
  state: BarReplayState;
  totalBars: number;
  currentBarLabel: string;
  onTogglePlay: () => void;
  onStep: (delta: number) => void;
  onSeek: (index: number) => void;
  onSpeed: (speed: number) => void;
  onExit: () => void;
  /** Armed-state shortcuts (TV "Select bar" menu): first / random bar. */
  onPickIndex?: (index: number) => void;
}) {
  if (state.status === "idle") return null;

  if (state.status === "armed") {
    return (
      <div className="absolute bottom-10 left-1/2 z-30 -translate-x-1/2">
        <div className="flex items-center gap-2 rounded-full border border-orange-500/40 bg-card/95 px-3.5 py-1.5 text-xs font-medium text-foreground shadow-xl backdrop-blur-sm">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-orange-500" />
          Bar Replay — click a bar to start from there
          {onPickIndex && totalBars > 0 && (
            <>
              <button
                type="button"
                className="rounded-full bg-secondary px-2 py-0.5 text-[11px] hover:bg-secondary/70"
                onClick={() => onPickIndex(0)}
              >
                First bar
              </button>
              <button
                type="button"
                className="rounded-full bg-secondary px-2 py-0.5 text-[11px] hover:bg-secondary/70"
                onClick={() =>
                  onPickIndex(Math.floor(Math.random() * Math.max(1, totalBars - 20)))
                }
              >
                Random bar
              </button>
            </>
          )}
          <span className="text-muted-foreground">Esc to cancel</span>
        </div>
      </div>
    );
  }

  const atEnd = state.index >= totalBars - 1;
  const btn =
    "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40 disabled:cursor-default";

  return (
    <div className="absolute bottom-10 left-1/2 z-30 -translate-x-1/2">
      <div className="flex items-center gap-1 rounded-full border border-orange-500/40 bg-card/95 px-2 py-1 shadow-xl backdrop-blur-sm">
        <span className="px-1 text-[10px] font-bold uppercase tracking-wider text-orange-500">
          Replay
        </span>
        <button
          type="button"
          title="Step back one bar"
          aria-label="Step back one bar"
          className={btn}
          disabled={state.index <= 0}
          onClick={() => onStep(-1)}
        >
          <SkipBack className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={state.playing ? "Pause replay (Space)" : "Play replay (Space)"}
          aria-label={state.playing ? "Pause replay" : "Play replay"}
          className={cn(btn, "bg-orange-500 text-white hover:bg-orange-500/90 hover:text-white")}
          disabled={atEnd && !state.playing}
          onClick={onTogglePlay}
        >
          {state.playing ? (
            <Pause className="h-3.5 w-3.5 fill-current" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" />
          )}
        </button>
        <button
          type="button"
          title="Step forward one bar (→)"
          aria-label="Step forward one bar"
          className={btn}
          disabled={atEnd}
          onClick={() => onStep(1)}
        >
          <SkipForward className="h-3.5 w-3.5" />
        </button>

        <input
          type="range"
          aria-label="Replay position"
          min={0}
          max={Math.max(0, totalBars - 1)}
          value={Math.max(0, state.index)}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="mx-1 h-1 w-24 cursor-pointer accent-orange-500 sm:w-36"
        />
        <span className="hidden whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground md:inline">
          {currentBarLabel}
        </span>
        <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
          {state.index + 1}/{totalBars}
        </span>

        <div className="ml-1 flex items-center gap-0.5">
          {BAR_REPLAY_SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              title={`Replay speed ${s}x`}
              aria-label={`Replay speed ${s}x`}
              onClick={() => onSpeed(s)}
              className={cn(
                "rounded px-1 py-0.5 text-[10px] font-medium transition-colors",
                state.speed === s
                  ? "bg-orange-500 text-white"
                  : "text-muted-foreground hover:bg-orange-500/20 hover:text-orange-500",
              )}
            >
              {s}x
            </button>
          ))}
        </div>

        <button
          type="button"
          title="Exit bar replay (Esc)"
          aria-label="Exit bar replay"
          className={btn}
          onClick={onExit}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
