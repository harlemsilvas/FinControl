import type { FastifyInstance } from 'fastify';
import type { Environment } from '../../config/environment.js';
import { dailyRunDate } from './notification-schedule.js';
import type { NotificationService } from './notification-service.js';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

// Desligado por padrao (NOTIFICATIONS_ENABLED=false). Confere a cada 5 minutos se esta na janela de envio do dia util;
// o registro de envios garante um aviso por destinatario/dia mesmo com reinicios da API.
export function registerNotifications(app: FastifyInstance, service: NotificationService, environment: Environment): void {
  if (!environment.NOTIFICATIONS_ENABLED) return;
  const config = { timeZone: environment.TZ, time: environment.NOTIFICATIONS_DAILY_TIME, windowHours: environment.NOTIFICATIONS_DAILY_WINDOW_HOURS };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const tick = (): void => {
    const referenceDate = dailyRunDate(new Date(), config);
    const work = referenceDate ? service.runDaily(referenceDate) : Promise.resolve();
    void work
      .catch((error: unknown) => app.log.error({ err: error instanceof Error ? error.name : 'erro' }, 'Avisos de vencimento falharam'))
      .finally(() => {
        if (stopped) return;
        timer = setTimeout(tick, CHECK_INTERVAL_MS);
        timer.unref();
      });
  };
  app.addHook('onReady', (done) => { tick(); done(); });
  app.addHook('onClose', (_instance, done) => { stopped = true; if (timer) clearTimeout(timer); done(); });
}
