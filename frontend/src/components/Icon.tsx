import { iconPath } from '@fooddex/core';

/** A line-art icon from the Fooddex set. */
export function Icon({ name, size = 22, color = 'currentColor', stroke = 1.7 }: { name: string | null | undefined; size?: number; color?: string; stroke?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPath(name)} />
    </svg>
  );
}
