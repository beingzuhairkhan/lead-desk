const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function istDayWindow(now = new Date(), dayOffset = 0) {
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const day = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() + dayOffset),
  );
  const nextDay = new Date(day);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const ymd = day.toISOString().slice(0, 10);
  const nextYmd = nextDay.toISOString().slice(0, 10);

  return {
    ymd,
    start: new Date(`${ymd}T00:00:00+05:30`),
    end: new Date(`${nextYmd}T00:00:00+05:30`),
  };
}
