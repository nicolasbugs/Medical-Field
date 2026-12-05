BEGIN;

CREATE SCHEMA IF NOT EXISTS clinical;

CREATE TABLE clinical.people (
    id uuid PRIMARY KEY,
    identification_status text NOT NULL CHECK (identification_status IN ('pending', 'identified')),
    full_name text,
    birth_date date,
    document_kind text,
    document_number text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (document_kind, document_number)
);

CREATE TABLE clinical.sync_receipts (
    device_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    professional_id uuid NOT NULL,
    request_hash text NOT NULL,
    outcome text NOT NULL CHECK (outcome = 'confirmed'),
    resource_id uuid NOT NULL REFERENCES clinical.people(id) DEFERRABLE INITIALLY DEFERRED,
    resulting_version integer NOT NULL CHECK (resulting_version > 0),
    processed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, operation_id)
);

CREATE TABLE clinical.audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id uuid NOT NULL,
    device_id uuid NOT NULL,
    action text NOT NULL,
    resource_type text NOT NULL,
    resource_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (device_id, operation_id)
);

COMMIT;
