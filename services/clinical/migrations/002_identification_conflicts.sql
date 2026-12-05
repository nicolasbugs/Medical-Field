BEGIN;

CREATE TABLE clinical.sync_conflicts (
    device_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    professional_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    base_version integer NOT NULL CHECK (base_version > 0),
    reason text NOT NULL CHECK (reason IN ('version_conflict', 'document_exists')),
    occurred_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, operation_id)
);

COMMIT;
