BEGIN;

CREATE SCHEMA IF NOT EXISTS documents;

CREATE TABLE documents.deliveries (
    id uuid PRIMARY KEY,
    requested_by uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    encounter_id uuid NOT NULL,
    recipient text NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'accepted', 'failed', 'unknown')),
    requested_at timestamptz NOT NULL,
    completed_at timestamptz,
    UNIQUE (requested_by, idempotency_key)
);
CREATE INDEX deliveries_encounter_requested ON documents.deliveries (encounter_id, requested_at DESC);

CREATE TABLE documents.http_access_logs (
    id uuid PRIMARY KEY,
    request_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL,
    client_ip inet,
    professional_id uuid,
    method text NOT NULL,
    route text NOT NULL,
    status_code integer NOT NULL,
    duration_ms integer NOT NULL CHECK (duration_ms >= 0)
);
CREATE INDEX http_access_logs_request_time ON documents.http_access_logs (request_id, occurred_at);

COMMIT;
