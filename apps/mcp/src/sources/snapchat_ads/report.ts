import type { Row } from "./client";
export function snapReportRows(data: Row): Row[] {
  const result: Row[] = [];
  for (const wrapper of data.total_stats ?? data.timeseries_stats ?? []) {
    const root = wrapper.total_stat ?? wrapper.timeseries_stat;
    if (!root) continue;
    const values = root.breakdown_stats?.ad ?? [root];
    for (const entity of values) {
      if (entity.timeseries)
        for (const t of entity.timeseries)
          result.push({
            ad_id: entity.id,
            date: String(t.start_time).slice(0, 10),
            ...t.stats,
          });
      else if (entity.stats) result.push({ ad_id: entity.id, ...entity.stats });
    }
  }
  return result;
}
export function snapMidnight(day: string, timezone: string): string {
  const target = Date.parse(day + "T00:00:00Z");
  let value = target;
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(
      fmt.formatToParts(new Date(value)).map((p) => [p.type, p.value]),
    );
    const wall = Date.parse(
      `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`,
    );
    value += target - wall;
  }
  return new Date(value).toISOString();
}
