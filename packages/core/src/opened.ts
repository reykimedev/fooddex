/** Opened-on countdown (#48), as the server counts it (fooddex.opened): dates are YYYY-MM-DD. */

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** When an opened package must be used by: opened-on plus the rule's days; null when not opened or no rule. */
export function openedUseBy(openedOn: string | null | undefined, days: number | null | undefined): string | null {
  return openedOn && days ? addDays(openedOn, days) : null;
}

/** The date that counts for "use soon": the earlier of best-before and the opened countdown. */
export function useBy(expiresOn: string | null | undefined, openedBy: string | null | undefined): string | null {
  const dates = [expiresOn, openedBy].filter((d): d is string => !!d).sort();
  return dates[0] ?? null;
}
