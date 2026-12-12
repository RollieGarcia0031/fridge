/**
 * Date helpers that work exclusively with local calendar parts.
 *
 * Using `toISOString()` here would shift the date by the timezone offset and
 * push e.g. a Sunday 23:00 local time onto the next day (or week), which is
 * exactly the class of bug that made the meal plan request a non-Monday week.
 */

/** Format a Date as YYYY-MM-DD using its local calendar parts (no UTC shift). */
export function toLocalISODate(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Parse a YYYY-MM-DD string as local midnight (no UTC shift). */
export function parseLocalISODate(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** ISO date (YYYY-MM-DD) of the Monday that starts the week containing `date`. */
export function getMondayISO(date: Date = new Date()): string {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = monday.getDay(); // 0=Sun .. 6=Sat
  // Sunday belongs to the week that started 6 days earlier
  monday.setDate(monday.getDate() + (day === 0 ? -6 : 1 - day));
  return toLocalISODate(monday);
}

/** Add whole weeks to a YYYY-MM-DD date, keeping the weekday stable. */
export function addWeeksISO(isoDate: string, weeks: number): string {
  const date = parseLocalISODate(isoDate);
  date.setDate(date.getDate() + weeks * 7);
  return toLocalISODate(date);
}
