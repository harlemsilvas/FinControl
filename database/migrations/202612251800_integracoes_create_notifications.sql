BEGIN;

CREATE TABLE integracoes.notification_recipients (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid REFERENCES cadastros.companies(id),
    full_name varchar(160) NOT NULL,
    email varchar(255),
    whatsapp_number varchar(20),
    receive_daily boolean NOT NULL DEFAULT true,
    receive_weekly boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_by uuid REFERENCES administracao.users(id),
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_by uuid REFERENCES administracao.users(id),
    deleted_at timestamptz,
    deleted_by uuid REFERENCES administracao.users(id),
    CONSTRAINT ck_notification_recipients_contact CHECK (email IS NOT NULL OR whatsapp_number IS NOT NULL),
    CONSTRAINT ck_notification_recipients_whatsapp CHECK (whatsapp_number IS NULL OR whatsapp_number ~ '^[0-9]{10,15}$')
);

CREATE INDEX ix_notification_recipients_active
    ON integracoes.notification_recipients (is_active)
    WHERE deleted_at IS NULL;

CREATE TABLE integracoes.notification_dispatches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_id uuid NOT NULL REFERENCES integracoes.notification_recipients(id),
    notification_type varchar(30) NOT NULL,
    channel varchar(20) NOT NULL,
    reference_date date NOT NULL,
    status varchar(20) NOT NULL DEFAULT 'PENDING',
    items_count integer NOT NULL DEFAULT 0,
    total_amount numeric(18,2) NOT NULL DEFAULT 0,
    provider_message_id varchar(255),
    error_message varchar(500),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at timestamptz,
    CONSTRAINT ck_notification_dispatches_type CHECK (notification_type IN ('DAILY_DUE', 'WEEKLY_SUMMARY')),
    CONSTRAINT ck_notification_dispatches_channel CHECK (channel IN ('EMAIL', 'WHATSAPP')),
    CONSTRAINT ck_notification_dispatches_status CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED'))
);

-- Um envio por destinatario, tipo, canal e dia: reinicios da API nao duplicam avisos.
CREATE UNIQUE INDEX ux_notification_dispatches_once
    ON integracoes.notification_dispatches (recipient_id, notification_type, channel, reference_date);

INSERT INTO administracao.permissions (code, name, description)
VALUES ('NOTIFICATION_MANAGE', 'Gerenciar avisos de vencimento',
        'Permite cadastrar destinatarios dos avisos de vencimento e disparar envios de teste.')
ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, is_active=true;

INSERT INTO administracao.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM administracao.roles r
CROSS JOIN administracao.permissions p
WHERE r.code IN ('MASTER', 'FINANCIAL_MANAGER') AND p.code = 'NOTIFICATION_MANAGE'
ON CONFLICT DO NOTHING;

COMMENT ON TABLE integracoes.notification_recipients IS
'Destinatarios dos avisos de vencimento (e-mail e WhatsApp). company_id nulo = todas as empresas.';
COMMENT ON TABLE integracoes.notification_dispatches IS
'Registro e controle de idempotencia dos avisos enviados.';

COMMIT;
