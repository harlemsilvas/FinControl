import type { Environment } from '../../config/environment.js';

export interface WhatsAppTemplateMessage {
  to: string;
  template: string;
  language: string;
  variables: string[];
  // Estavel por envio logico (reenvio automatico repete a chave); nova a cada envio manual.
  idempotencyKey: string;
}

export interface WhatsAppSendResult {
  // Id da outbox no gateway. E BIGSERIAL no whatsapp-saas e o driver `pg` devolve BIGINT como string: sempre texto aqui.
  outboxId: string | null;
  status: string | null;
  // O gateway ja tinha aceito este envio (mesma chave): nao foi enfileirado de novo.
  alreadyAccepted: boolean;
}

export interface WhatsAppSender {
  readonly enabled: boolean;
  sendTemplate(message: WhatsAppTemplateMessage): Promise<WhatsAppSendResult>;
}

export class DisabledWhatsAppSender implements WhatsAppSender {
  readonly enabled = false;

  sendTemplate(): Promise<WhatsAppSendResult> {
    return Promise.resolve({ outboxId: null, status: null, alreadyAccepted: false });
  }
}

interface GatewayBody { error?: unknown; outbox_id?: unknown; status?: unknown; duplicate?: unknown }

const short = (value: unknown): string => (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').slice(0, 200);
// Aceita numero inteiro seguro ou texto so com digitos (como o `pg` serializa BIGINT); qualquer outra coisa vira null.
const idOrNull = (value: unknown): string | null => {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  return typeof value === 'string' && /^\d{1,20}$/.test(value) ? value : null;
};
const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

// Cliente do whatsapp-saas: POST /api/admin/empresas/:id/templates/send (chave por empresa, Idempotency-Key).
// 202 = ACEITO pelo gateway (enfileirado), nao entregue. As mensagens de erro nunca incluem a chave, o telefone nem as variaveis.
export class GatewayWhatsAppSender implements WhatsAppSender {
  readonly enabled = true;
  private readonly url: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(environment: Environment) {
    if (!environment.WHATSAPP_GATEWAY_URL || !environment.WHATSAPP_GATEWAY_API_KEY || !environment.WHATSAPP_GATEWAY_COMPANY_ID) {
      throw new Error('WHATSAPP_GATEWAY_URL, WHATSAPP_GATEWAY_API_KEY and WHATSAPP_GATEWAY_COMPANY_ID are required when WhatsApp notifications are enabled');
    }
    this.url = `${environment.WHATSAPP_GATEWAY_URL.replace(/\/$/, '')}/api/admin/empresas/${String(environment.WHATSAPP_GATEWAY_COMPANY_ID)}/templates/send`;
    this.apiKey = environment.WHATSAPP_GATEWAY_API_KEY;
    this.timeoutMs = environment.WHATSAPP_GATEWAY_TIMEOUT_MS;
  }

  async sendTemplate(message: WhatsAppTemplateMessage): Promise<WhatsAppSendResult> {
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'idempotency-key': message.idempotencyKey },
        body: JSON.stringify({ to: message.to, template: message.template, language: message.language, variables: message.variables }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new Error(`Gateway WhatsApp indisponivel (${error instanceof Error ? error.name : 'erro'})`);
    }

    const body = await response.json().catch(() => ({})) as GatewayBody;
    const outboxId = idOrNull(body.outbox_id);
    const status = textOrNull(body.status);

    if (response.status === 202 || (response.status === 409 && outboxId !== null)) {
      // Duplicata cujo envio original morreu no gateway: nao reenvia sozinho; nao pode contar como enviado.
      if (status === 'dead') throw new Error('Gateway WhatsApp: o envio anterior desta chave terminou como dead (use o envio manual)');
      return { outboxId, status, alreadyAccepted: response.status === 409 || body.duplicate === true };
    }
    throw new Error(`Gateway WhatsApp respondeu ${response.status}: ${short(body.error) || 'sem detalhe'}`);
  }
}

export function createWhatsAppSender(environment: Environment): WhatsAppSender {
  return environment.NOTIFICATIONS_WHATSAPP_ENABLED ? new GatewayWhatsAppSender(environment) : new DisabledWhatsAppSender();
}
