export type MonthlyAmount = {
  amount: number;
  method: string;
  confidence: number;
};

export function contractMonthCount(startDate: string, endDate: string): number {
  const start = new Date(`${startDate.slice(0, 10)}T00:00:00.000Z`);
  const end = new Date(`${endDate.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) {
    throw new Error("The contract period is invalid.");
  }
  return (end.getUTCFullYear() - start.getUTCFullYear()) * 12
    + end.getUTCMonth() - start.getUTCMonth() + 1;
}

export function contractAmountFromSchedule(
  startDate: string,
  endDate: string,
  scheduledAmounts: Map<string, number>,
): number | null {
  const months = contractMonthCount(startDate, endDate);
  if (scheduledAmounts.size !== months) return null;
  let year = Number(startDate.slice(0, 4));
  let month = Number(startDate.slice(5, 7));
  const endPeriod = endDate.slice(0, 7);
  let total = 0;
  for (let index = 0; index < months; index += 1) {
    const period = `${year}-${String(month).padStart(2, "0")}`;
    if (period > endPeriod) return null;
    const amount = scheduledAmounts.get(period);
    if (amount === undefined) return null;
    total += amount;
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return Math.round(total * 100) / 100;
}

export function amountForContractPeriod(
  period: string,
  startDate: string,
  endDate: string,
  scheduledAmounts: Map<string, number>,
  agreedAmount: number | null,
): MonthlyAmount | null {
  if (period < startDate.slice(0, 7) || period > endDate.slice(0, 7)) return null;

  const scheduledAmount = scheduledAmounts.get(period);
  if (scheduledAmount !== undefined) {
    return { amount: scheduledAmount, method: "Anacle monthly schedule", confidence: 95 };
  }
  if (scheduledAmounts.size > 0) return null;
  if (agreedAmount === null) return null;

  const months = contractMonthCount(startDate, endDate);
  const amount = Math.round((agreedAmount / months) * 100) / 100;
  if (amount <= 0) return null;
  return {
    amount,
    method: `Agreed contract amount ÷ ${months} contract months`,
    confidence: 70,
  };
}

export function has101GoodsReceipt(
  rows: { postingDate: string; movementType: string }[],
  period: string,
): boolean {
  return rows.some((row) =>
    row.movementType.trim() === "101" && row.postingDate.slice(0, 7) === period,
  );
}

export function shouldEvaluateContractPeriod(
  period: string,
  startDate: string,
  endDate: string,
  history: { postingDate: string; movementType: string }[],
): boolean {
  const activeContractPeriod = period >= startDate.slice(0, 7) && period <= endDate.slice(0, 7);
  return activeContractPeriod || has101GoodsReceipt(history, period);
}

export function identifyServiceType(description: string, suppliedType = ""): string {
  if (suppliedType.trim()) return suppliedType.trim();
  if (/\bclean(?:ing|er|ers)?\b|\bjanitorial\b/i.test(description)) return "Cleaning Services";
  if (/\bmaint(?:enance|ain|aining)?\b|\brepair(?:s)?\b/i.test(description)) return "Maintenance";
  if (/\bsecur(?:ity|e)\b|\bguard(?:s)?\b/i.test(description)) return "Security Services";
  return "Unclassified";
}

function excelDate(serial: number): Date {
  return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
}

export function parseSourceDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  let date: Date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === "number" && Number.isFinite(value)) {
    date = excelDate(value);
  } else {
    const raw = String(value).trim();
    const dayFirst = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
    const namedMonth = /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/.exec(raw);
    const monthIndex = namedMonth
      ? ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
        .indexOf(namedMonth[2].slice(0, 3).toLowerCase())
      : -1;
    if (dayFirst) {
      date = new Date(Date.UTC(Number(dayFirst[3]), Number(dayFirst[2]) - 1, Number(dayFirst[1])));
    } else if (namedMonth && monthIndex >= 0) {
      date = new Date(Date.UTC(Number(namedMonth[3]), monthIndex, Number(namedMonth[1])));
    } else {
      date = new Date(raw);
    }
  }
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export function contractDatesFromMaterialText(
  materialText: string,
): { startDate: string; endDate: string } | null {
  const datePattern = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/g;
  const matches = materialText.match(datePattern) ?? [];
  if (matches.length < 2) return null;
  const startDate = parseSourceDate(matches[0]);
  const endDate = parseSourceDate(matches[1]);
  if (!startDate || !endDate || endDate < startDate) return null;
  return { startDate, endDate };
}
