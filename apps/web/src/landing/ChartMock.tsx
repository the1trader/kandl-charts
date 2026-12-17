/**
 * Illustrative chart visual for the landing hero, drawn in SVG.
 *
 * This is deliberately NOT a screenshot and NOT live data: it shows what the
 * terminal looks like (candles, "Sessions by ONE club" session boxes, a trend
 * line, fib levels) without claiming prices that are not real. The caption
 * under the card says so.
 */

const CLOSES = [
  100, 101, 100.4, 102, 101.2, 100.6, 101.8, 102.6, 101.9, 103, 104.2, 103.4, 104.8, 105.6,
  104.9, 106.4, 107.8, 107, 108.6, 109.4, 108.7, 110.2, 111.5, 110.6, 112.4, 113.8, 112.9,
  114.6, 115.4, 114.7, 116.2, 117.6, 116.8, 118.4,
];

const PLOT = { left: 10, right: 692, top: 34, bottom: 356 };
const MIN = 98;
const MAX = 121;

function y(value: number): number {
  return PLOT.bottom - ((value - MIN) / (MAX - MIN)) * (PLOT.bottom - PLOT.top);
}

const SESSIONS = [
  { label: "ASIA", from: 10, to: 216, fill: "#2962ff", text: "#2962ff" },
  { label: "LONDON", from: 216, to: 462, fill: "#089981", text: "#067a68" },
  { label: "NEW YORK", from: 462, to: 692, fill: "#ff9800", text: "#b26a00" },
];

const GRID = [
  { value: 119.5, label: "2,960" },
  { value: 113.75, label: "2,935" },
  { value: 108, label: "2,910" },
  { value: 102.25, label: "2,885" },
  { value: 96.5, label: "2,860" },
];

// Fib retracement over the last swing (low ~108.7, high ~118.4).
const FIB = [
  { level: "0", value: 118.4 },
  { level: "0.382", value: 114.7 },
  { level: "0.5", value: 113.55 },
  { level: "0.618", value: 112.4 },
  { level: "1", value: 108.7 },
];

export function ChartMock() {
  const step = (PLOT.right - PLOT.left) / CLOSES.length;
  const bodyW = Math.min(11, step * 0.58);
  const last = CLOSES[CLOSES.length - 1] ?? 0;

  return (
    <svg
      viewBox="0 0 760 392"
      role="img"
      aria-label="Illustrative Kandl chart: candlesticks with Asia, London and New York session boxes, a trend line and Fibonacci levels"
      className="block h-auto w-full"
    >
      {/* Session boxes (Sessions by ONE club) */}
      {SESSIONS.map((s) => (
        <g key={s.label}>
          <rect
            x={s.from}
            y={PLOT.top - 6}
            width={s.to - s.from}
            height={PLOT.bottom - PLOT.top + 6}
            fill={s.fill}
            opacity={0.07}
          />
          <line
            x1={s.from}
            y1={PLOT.top - 6}
            x2={s.from}
            y2={PLOT.bottom}
            stroke={s.fill}
            strokeWidth={1}
            strokeDasharray="3 4"
            opacity={0.45}
          />
          <text
            x={s.from + 8}
            y={PLOT.top + 10}
            fontSize={10}
            fontWeight={700}
            letterSpacing={1.2}
            fill={s.text}
          >
            {s.label}
          </text>
        </g>
      ))}

      {/* Gridlines + price axis */}
      {GRID.map((g) => (
        <g key={g.label}>
          <line
            x1={PLOT.left}
            y1={y(g.value)}
            x2={PLOT.right}
            y2={y(g.value)}
            stroke="#e3e6ea"
            strokeWidth={1}
          />
          <text x={PLOT.right + 8} y={y(g.value) + 3.5} fontSize={10.5} fill="#787b86">
            {g.label}
          </text>
        </g>
      ))}

      {/* Fib levels */}
      {FIB.map((f) => (
        <g key={f.level}>
          <line
            x1={462}
            y1={y(f.value)}
            x2={PLOT.right}
            y2={y(f.value)}
            stroke="#7e57c2"
            strokeWidth={1}
            opacity={0.55}
          />
          <text x={466} y={y(f.value) - 3} fontSize={9.5} fill="#7e57c2">
            {f.level}
          </text>
        </g>
      ))}

      {/* Candles */}
      {CLOSES.map((close, i) => {
        const open = i === 0 ? close - 0.6 : (CLOSES[i - 1] ?? close);
        const up = close >= open;
        const color = up ? "#089981" : "#f23645";
        const cx = PLOT.left + step * i + step / 2;
        const high = Math.max(open, close) + 0.55 + (i % 3) * 0.18;
        const low = Math.min(open, close) - 0.55 - ((i + 1) % 3) * 0.18;
        const top = y(Math.max(open, close));
        const height = Math.max(2, Math.abs(y(open) - y(close)));
        return (
          <g key={i}>
            <line x1={cx} y1={y(high)} x2={cx} y2={y(low)} stroke={color} strokeWidth={1.4} />
            <rect x={cx - bodyW / 2} y={top} width={bodyW} height={height} rx={1} fill={color} />
          </g>
        );
      })}

      {/* Trend line with handles */}
      <line
        x1={PLOT.left + step * 5.5}
        y1={y(99.2)}
        x2={PLOT.left + step * 31.5}
        y2={y(115.2)}
        stroke="#2962ff"
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      {[
        { cx: PLOT.left + step * 5.5, cy: y(99.2) },
        { cx: PLOT.left + step * 31.5, cy: y(115.2) },
      ].map((p, i) => (
        <circle
          key={i}
          cx={p.cx}
          cy={p.cy}
          r={4}
          fill="#ffffff"
          stroke="#2962ff"
          strokeWidth={1.8}
        />
      ))}

      {/* Last price */}
      <line
        x1={PLOT.left}
        y1={y(last)}
        x2={PLOT.right}
        y2={y(last)}
        stroke="#089981"
        strokeWidth={1}
        strokeDasharray="5 4"
        opacity={0.8}
      />
      <rect x={PLOT.right + 2} y={y(last) - 10} width={56} height={20} rx={4} fill="#089981" />
      <text
        x={PLOT.right + 30}
        y={y(last) + 3.5}
        fontSize={10.5}
        fontWeight={600}
        fill="#ffffff"
        textAnchor="middle"
      >
        2,948.7
      </text>

      {/* Time axis */}
      {["08:00", "12:00", "16:00", "20:00"].map((t, i) => (
        <text
          key={t}
          x={PLOT.left + 70 + i * 185}
          y={PLOT.bottom + 24}
          fontSize={10.5}
          fill="#787b86"
          textAnchor="middle"
        >
          {t}
        </text>
      ))}
    </svg>
  );
}
