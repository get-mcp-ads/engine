export function redditDays(since: string, until: string, breakdowns: string[]) {
  const timed = breakdowns.includes("DATE") || breakdowns.includes("HOUR");
  const dated = since === until || timed;
  const next = new Date(Date.parse(until + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  const used = dated && !timed ? [...breakdowns, "DATE"] : breakdowns;
  if (used.length > 3) throw new Error("Reddit reads a single day with the DATE breakdown: use at most two other breakdowns.");
  return {
    startsAt: since + "T00:00:00Z",
    endsAt: (dated ? next : until) + "T00:00:00Z",
    breakdowns: used,
    keep: <T extends Record<string, unknown>>(rows: T[]) =>
      dated ? rows.filter((r) => { const d = String(r.date ?? r.DATE ?? "").slice(0, 10); return d >= since && d <= until; }) : rows,
  };
}
