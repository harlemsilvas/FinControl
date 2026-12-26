import type { FastifyInstance } from 'fastify';
import type { Environment } from '../../config/environment.js';
import { dailyRunDate, weeklyRunDate } from './notification-schedule.js';
import type { NotificationService } from './notification-service.js';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

// Segunda-feira: alem do aviso diario, envia o resumo da semana a quem marcou receive_weekly.
// Desligado por padrao (NOTIFICATIONS_ENABLED=false). Confere a cada 5 minutos se esta na janela de envio do dia util;
// o registro de envios garante um aviso por destinatario/dia mesmo com reinicios da API.
export function registerNotifications(app: FastifyInstance, service: NotificationService, environment: Environment): void {
  if (!environment.NOTIFICATIONS_ENABLED) return;
  const config = { timeZone: environment.TZ, time: environment.NOTIFICATIONS_DAILY_TIME, windowHours: environment.NOTIFICATIONS_DAILY_WINDOW_HOURS };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const tick = (): void => {
    const now = new Date();
    const dailyDate = dailyRunDate(now, config);
    const weeklyDate = weeklyRunDate(now, config);
    // Em sequencia (diario, depois semanal): na segunda saem dois e-mails separados, sem concorrencia.
    const work = (dailyDate ? service.runDaily(dailyDate) : Promise.resolve())
      .then(() => (weeklyDate ? service.runWeekly(weeklyDate) : undefined));
    void work
      .catch((error: unknown) => app.log.error({ err: error instanceof Error ? error.name : 'erro' }, 'Avisos de vencimento/resumo semanal falharam'))
      .finally(() => {
        if (stopped) return;
        timer = setTimeout(tick, CHECK_INTERVAL_MS);
        timer.unref();
      });
  };
  app.addHook('onReady', (done) => { tick(); done(); });
  app.addHook('onClose', (_instance, done) => { stopped = true; if (timer) clearTimeout(timer); done(); });
}
