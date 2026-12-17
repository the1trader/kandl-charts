import { Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../../lib/utils.ts";
import { TvColorPalettePopover } from "./TvColorPicker.tsx";

/** TradingView uppercase muted section label. */
export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <div className="mb-2 mt-5 text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground/75 first:mt-0">
      {children}
    </div>
  );
}

/** TradingView-authentic rounded-square checkbox with crisp check mark. */
export function TvCheckbox({
  checked,
  disabled = false,
  onChange,
  label,
  hint,
  indent = false,
  right,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  indent?: boolean;
  right?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 py-1.5",
        indent && "pl-6",
        disabled && "opacity-40 pointer-events-none",
      )}
    >
      <label className="flex items-start gap-2.5 cursor-pointer select-none min-w-0 flex-1">
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          className={cn(
            "mt-[1px] flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-[3px] border transition-colors",
            checked
              ? "border-foreground bg-foreground text-background"
              : "border-muted-foreground/50 bg-transparent hover:border-foreground/70",
          )}
        >
          {checked && <Check className="h-3 w-3 stroke-[3]" />}
        </button>
        <div className="min-w-0">
          <div className="text-[12.5px] leading-tight text-foreground">{label}</div>
          {hint && <div className="mt-0.5 text-[10.5px] text-muted-foreground/75">{hint}</div>}
        </div>
      </label>
      {right && <div className="flex items-center gap-2 shrink-0">{right}</div>}
    </div>
  );
}

/** TradingView two-column setting row (label left, control right). */
export function TvRow({
  label,
  hint,
  disabled = false,
  children,
}: {
  label: string;
  hint?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[185px_minmax(0,1fr)] items-center gap-4 py-1.5",
        disabled && "opacity-40 pointer-events-none",
      )}
    >
      <div className="min-w-0">
        <div className="text-[12.5px] text-foreground leading-tight">{label}</div>
        {hint && <div className="mt-0.5 text-[10.5px] text-muted-foreground/75">{hint}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 min-w-0">{children}</div>
    </div>
  );
}

/** TradingView rounded-rectangle color swatch button opening the 10×7 color palette. */
export function TvColorBox({
  value,
  fallback,
  disabled = false,
  title,
  onChange,
}: {
  value: string;
  fallback: string;
  disabled?: boolean;
  title?: string;
  onChange: (v: string) => void;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const display = value || fallback;

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        title={title ?? display}
        onClick={(e) => {
          e.stopPropagation();
          setAnchor((prev) => (prev ? null : e.currentTarget.getBoundingClientRect()));
        }}
        className={cn(
          "relative flex h-7 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border/90 bg-background/60 p-0.5 transition-colors hover:border-foreground/50",
          anchor && "border-primary ring-1 ring-primary/40",
          disabled && "opacity-40 cursor-not-allowed",
        )}
      >
        <span
          className="relative h-full w-full overflow-hidden rounded-[3px]"
          style={{
            background:
              "repeating-conic-gradient(rgba(255,255,255,0.18) 0% 25%, rgba(255,255,255,0.04) 0% 50%) 0 0 / 6px 6px",
          }}
        >
          <span className="block h-full w-full" style={{ backgroundColor: display }} />
        </span>
      </button>
      {anchor && !disabled && (
        <TvColorPalettePopover
          color={display}
          anchorRect={anchor}
          onColorChange={onChange}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  );
}

/** TradingView clean dropdown select. */
export function TvSelect<T extends string = string>({
  value,
  options,
  disabled = false,
  className,
  onChange,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  disabled?: boolean;
  className?: string;
  onChange: (v: T) => void;
}) {
  return (
    <select
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={cn(
        "h-7 min-w-[140px] rounded-md border border-border/90 bg-background/80 px-2.5 text-xs text-foreground focus:border-primary focus:outline-none disabled:cursor-not-allowed",
        className,
      )}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

/** TradingView numeric box with unit suffix (e.g. `10 %`, `6 bars`). */
export function TvNumberBox({
  value,
  min,
  max,
  suffix,
  disabled = false,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  suffix?: string;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        min={min}
        max={max}
        disabled={disabled}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, Math.round(n))));
        }}
        className="h-7 w-20 rounded-md border border-border/90 bg-background/80 px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
      />
      {suffix && <span className="text-xs text-muted-foreground">{suffix}</span>}
    </div>
  );
}

// ── Legacy compatibility exports (used by other components/tests) ──

export function Switch({
  checked,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-0 p-0 transition-colors disabled:cursor-not-allowed",
        checked ? "bg-primary" : "bg-secondary",
      )}
    >
      <span
        className={cn(
          "inline-block h-4 w-4 rounded-full bg-white shadow transition-transform",
          checked ? "translate-x-[18px]" : "translate-x-[2px]",
        )}
      />
    </button>
  );
}

export function ToggleRow({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <TvCheckbox
      label={label}
      hint={hint}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

export function ColorSwatch({
  value,
  fallback,
  disabled = false,
  onChange,
}: {
  value: string;
  fallback: string;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  return <TvColorBox value={value} fallback={fallback} disabled={disabled} onChange={onChange} />;
}

export function ColorRow({
  label,
  hint,
  value,
  fallback,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  fallback: string;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <TvRow label={label} hint={hint} disabled={disabled}>
      <TvColorBox value={value} fallback={fallback} disabled={disabled} onChange={onChange} />
      {value && !disabled && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="text-[11px] text-muted-foreground hover:text-foreground"
        >
          Reset
        </button>
      )}
    </TvRow>
  );
}

export function ColorPairRow({
  label,
  hint,
  a,
  b,
}: {
  label: string;
  hint?: string;
  a: { value: string; fallback: string; onChange: (v: string) => void };
  b: { value: string; fallback: string; onChange: (v: string) => void };
}) {
  return (
    <TvRow label={label} hint={hint}>
      <TvColorBox {...a} />
      <TvColorBox {...b} />
    </TvRow>
  );
}

export function SliderRow({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  disabled = false,
  formatValue,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  formatValue?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <TvRow label={label} hint={hint} disabled={disabled}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-28 cursor-pointer accent-primary disabled:cursor-not-allowed"
      />
      <span className="w-12 font-mono text-[11px] text-muted-foreground">
        {formatValue ? formatValue(value) : String(value)}
      </span>
    </TvRow>
  );
}

export function SelectRow<T extends string = string>({
  label,
  hint,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  disabled?: boolean;
  onChange: (v: T) => void;
}) {
  return (
    <TvRow label={label} hint={hint} disabled={disabled}>
      <TvSelect value={value} options={options} disabled={disabled} onChange={onChange} />
    </TvRow>
  );
}

export function TextRow({
  label,
  hint,
  value,
  placeholder,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <TvRow label={label} hint={hint} disabled={disabled}>
      <input
        type="text"
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-44 rounded-md border border-border/90 bg-background/80 px-2.5 text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none disabled:cursor-not-allowed"
      />
    </TvRow>
  );
}
