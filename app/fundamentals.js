// The figures of the company panel, worked out from the reports as server.py sends them: newest first.
const daysBetween = (from, to) => (new Date(to) - new Date(from)) / 86_400_000;
const aYearApart = (from, to) => Math.abs(daysBetween(from, to) - 365) <= 15;

/** Four quarters, skipping the newest ones asked for, or null unless they are in a row. */
export function fourQuarters(quarters, skip = 0) {
  const four = quarters.slice(skip, skip + 4);
  // In a row they span about 273 days between the first and the last closing.
  return four.length === 4 && daysBetween(four[3].end, four[0].end) <= 290 ? four : null;
}

export const total = (rows, key) => (rows.some((row) => row[key] == null) ? null : rows.reduce((sum, row) => sum + row[key], 0));

// A percentage from or to a loss means nothing.
const change = (now, before) => (now == null || before == null || now < 0 || before <= 0 ? null : (now / before - 1) * 100);

/** Null when there is neither a whole year of quarters nor a yearly report. */
export function figures({ quarters, years, balance, foreign, currency }, price) {
  const last = fourQuarters(quarters);
  const [now, before] = last ? [last, fourQuarters(quarters, 4)] : [years.slice(0, 1), years.slice(1, 2)];
  if (!now.length) return null;
  const { end } = now[0];
  const sum = (key) => total(now, key);
  const growth = (key) => (before?.length && aYearApart(before[0].end, end) ? change(sum(key), total(before, key)) : null);
  const margin = (key) => (sum('revenue') > 0 && sum(key) != null ? (100 * sum(key)) / sum('revenue') : null);

  const counted = quarters.find((row) => row.shares);
  const counting = counted && quarters.find((row) => row.shares && aYearApart(row.end, counted.end));
  // Some only report the average of the quarter, close enough for an approximate value.
  const shares = balance?.shares ?? counted?.shares;
  const eps = last && currency === 'USD' ? total(last, 'eps') : null;
  return {
    end,
    yearly: !last,
    revenue: sum('revenue'),
    revenueGrowth: growth('revenue'),
    profit: sum('profit'),
    profitGrowth: growth('profit'),
    operatingMargin: margin('operating'),
    netMargin: margin('profit'),
    freeCash: sum('freeCash'),
    // One share traded in the US may stand for several of a foreign company.
    marketValue: !foreign && shares ? shares * price : null,
    marketValueDerived: !balance?.shares,
    earningsRatio: eps == null ? null : eps > 0 ? price / eps : 'loss',
    sharesChange: counting ? change(counted.shares, counting.shares) : null,
  };
}
