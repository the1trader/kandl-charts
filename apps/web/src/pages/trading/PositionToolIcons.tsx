/**
 * Long/short position tool icons (left rail, flyouts, favorites bar).
 *
 * Design: a miniature of the on-chart position box — profit/loss zones
 * split by an entry line that protrudes past the box on both sides, so
 * the silhouette never reads as the plain Rectangle (empty square) or
 * Parallel Channel (two bare lines) icons next to it.
 *
 * - Long: green profit zone ABOVE the entry line, red loss zone below.
 *   Short is the exact inverse.
 * - The profit zone is deliberately taller than the loss zone
 *   (10.25 vs 6.25 units, ~1.6:1 reward:risk), so long vs short is
 *   distinguishable by SHAPE alone at 14px — not hue alone.
 * - Colour is the only colour in the rail and it means something:
 *   the --buy/--sell tokens (theme-aware, dark + light). Fill opacity
 *   0.68 because the on-chart zones' ~7% translucency is invisible at
 *   icon size; 0.68 stays quiet next to the monochrome neighbours
 *   while both zones still read at 14px (flyout) / 17px (rail).
 * - Stroke 1.75 on a 24 viewBox matches the custom Tv* rail icons;
 *   outline + entry line use currentColor so hover/active states
 *   behave exactly like every other rail icon.
 */

const BOX = { x: 4.5, y: 3.75, width: 15, height: 16.5 } as const;
/** Entry line offset from centre: profit zone 10.25u tall, loss 6.25u. */
const ENTRY_OFFSET = 2;
const ZONE_FILL_OPACITY = 0.68;

function PositionToolIcon({
  side,
  className,
}: {
  side: "long" | "short";
  className?: string;
}) {
  const entryY = side === "long" ? 12 + ENTRY_OFFSET : 12 - ENTRY_OFFSET;
  const profitAbove = side === "long";
  const topHeight = entryY - BOX.y;
  const bottomHeight = BOX.y + BOX.height - entryY;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      data-position-icon={side}
    >
      <rect
        x={BOX.x}
        y={BOX.y}
        width={BOX.width}
        height={topHeight}
        fill={profitAbove ? "hsl(var(--buy))" : "hsl(var(--sell))"}
        fillOpacity={ZONE_FILL_OPACITY}
        stroke="none"
        data-zone={profitAbove ? "profit" : "loss"}
      />
      <rect
        x={BOX.x}
        y={entryY}
        width={BOX.width}
        height={bottomHeight}
        fill={profitAbove ? "hsl(var(--sell))" : "hsl(var(--buy))"}
        fillOpacity={ZONE_FILL_OPACITY}
        stroke="none"
        data-zone={profitAbove ? "loss" : "profit"}
      />
      <rect x={BOX.x} y={BOX.y} width={BOX.width} height={BOX.height} data-zone="outline" />
      <line x1="2.75" y1={entryY} x2="21.25" y2={entryY} data-zone="entry" />
    </svg>
  );
}

export function LongPositionIcon({ className }: { className?: string }) {
  return <PositionToolIcon side="long" className={className} />;
}

export function ShortPositionIcon({ className }: { className?: string }) {
  return <PositionToolIcon side="short" className={className} />;
}
