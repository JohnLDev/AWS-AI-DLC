export interface RetryWait {
  /** Meses de calendário (produção: 3). */
  months: number;
  /** Se informado (só `local` e `workshop`), vale no lugar dos meses. */
  seconds?: number;
}

function daysInMonthUtc(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * Soma meses de calendário em UTC. Se o dia não existir no mês de destino, usa o último dia desse mês
 * (31/01 mais 3 meses vira 30/04). O horário do dia é mantido (R-RTY-02).
 */
export function addCalendarMonthsUtc(date: Date, months: number): Date {
  const targetMonth = date.getUTCMonth() + months;
  const firstOfTarget = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      targetMonth,
      1,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
  const lastDay = daysInMonthUtc(firstOfTarget.getUTCFullYear(), firstOfTarget.getUTCMonth());
  firstOfTarget.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return firstOfTarget;
}

/** Instante a partir do qual a nova tentativa é aceita, contado da negação mais recente. */
export function retryAvailableAt(declinedAt: Date, wait: RetryWait): Date {
  if (wait.seconds !== undefined) return new Date(declinedAt.getTime() + wait.seconds * 1000);
  return addCalendarMonthsUtc(declinedAt, wait.months);
}
