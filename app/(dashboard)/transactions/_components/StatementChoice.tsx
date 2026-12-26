import type { ReactNode } from "react";

export default function StatementChoice<T extends string>({ label, accessibleLabel, value, onChange, children }: {
  label: string; accessibleLabel?: string; value: T; onChange: (value: T) => void; children: ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium leading-snug">
      {label}
      <select name={(accessibleLabel ?? label).toLowerCase().replace(/[^a-z0-9]+/g, "-")} aria-label={accessibleLabel}
        autoComplete="off" value={value} onChange={(event) => onChange(event.currentTarget.value as T)}
        className="h-11 w-full min-w-0 cursor-pointer rounded-md border border-input bg-background px-2 text-base text-foreground hover:border-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm">
        {children}
      </select>
    </label>
  );
}
