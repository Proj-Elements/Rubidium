"use client";

import { Glyph } from "./icons";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="inline-flex min-w-0 items-center gap-2.5 select-none">
      <span className="bg-accent text-accent-foreground inline-grid size-8 shrink-0 place-items-center rounded-xl shadow-xs">
        <Glyph name="bellDot" size={16} />
      </span>
      {!compact && (
        <span
          className="text-foreground truncate text-base font-bold tracking-tight"
          data-sidebar="label"
        >
          Rubidium<span className="text-accent">.</span>
        </span>
      )}
    </div>
  );
}
