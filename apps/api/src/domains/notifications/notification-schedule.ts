export interface DailyScheduleConfig {
  timeZone: string;
  time: string; // HH:MM no fuso da empresa
  windowHours: number;
}

interface ZonedParts { date: string; weekday: string; minutes: number }

function zonedParts(now: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, weekday: get('weekday'), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

const inWindow = (minutes: number, config: DailyScheduleConfig): boolean => {
  const [hour = 0, minute = 0] = config.time.split(':').map(Number);
  const start = hour * 60 + minute;
  return minutes >= start && minutes < start + config.windowHours * 60;
};

// Retorna a data de referencia (YYYY-MM-DD) se agora e dia util e esta dentro da janela de envio; senao null.
// A janela (e nao um horario exato) permite recuperar o envio se a API estiver reiniciando as 07:30. A idempotencia
// fica no registro de envios.
export function dailyRunDate(now: Date, config: DailyScheduleConfig): string | null {
  const { date, weekday, minutes } = zonedParts(now, config.timeZone);
  if (weekday === 'Sat' || weekday === 'Sun') return null;
  return inWindow(minutes, config) ? date : null;
}

// Resumo semanal: so na segunda-feira, na mesma janela do aviso diario. A data de referencia e a propria segunda.
export function weeklyRunDate(now: Date, config: DailyScheduleConfig): string | null {
  const { date, weekday, minutes } = zonedParts(now, config.timeZone);
  return weekday === 'Mon' && inWindow(minutes, config) ? date : null;
}

const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

// Na sexta o aviso cobre tambem sabado e domingo, que nao tem aviso proprio.
export function dailyRangeEnd(referenceDate: string): string {
  const weekday = new Date(`${referenceDate}T00:00:00Z`).getUTCDay();
  return weekday === 5 ? addDays(referenceDate, 2) : referenceDate;
}

// O resumo semanal cobre segunda a domingo (7 dias a partir da segunda).
export const weeklyRangeEnd = (monday: string): string => addDays(monday, 6);

// Segunda-feira da semana de uma data (a propria data, se ja for segunda). Usado nos envios/previas manuais.
export function weekStart(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}
