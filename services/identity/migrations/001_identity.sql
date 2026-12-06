CREATE SCHEMA IF NOT EXISTS identity;

CREATE TABLE identity.professionals (
    id uuid PRIMARY KEY,
    display_name text NOT NULL CHECK (length(trim(display_name)) > 0),
    status text NOT NULL CHECK (status IN ('active', 'inactive')),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);

CREATE TABLE identity.professional_registrations (
    id uuid PRIMARY KEY,
    professional_id uuid NOT NULL REFERENCES identity.professionals(id),
    kind text NOT NULL CHECK (kind IN ('crm', 'coren', 'rescuer')),
    issuer text NOT NULL CHECK (length(trim(issuer)) > 0),
    number_normalized text NOT NULL CHECK (length(number_normalized) > 0),
    UNIQUE (kind, issuer, number_normalized)
);
CREATE INDEX professional_registrations_professional ON identity.professional_registrations (professional_id);

CREATE TABLE identity.credentials (
    professional_id uuid PRIMARY KEY REFERENCES identity.professionals(id),
    password_hash text NOT NULL,
    changed_at timestamptz NOT NULL
);

CREATE TABLE identity.professional_roles (
    professional_id uuid NOT NULL REFERENCES identity.professionals(id),
    role text NOT NULL CHECK (role IN ('field', 'portal')),
    PRIMARY KEY (professional_id, role)
);

CREATE TABLE identity.http_access_logs (
    id uuid PRIMARY KEY,
    request_id text NOT NULL,
    occurred_at timestamptz NOT NULL,
    client_ip inet,
    professional_id uuid REFERENCES identity.professionals(id),
    method text NOT NULL,
    route text NOT NULL,
    status_code integer NOT NULL,
    duration_ms integer NOT NULL CHECK (duration_ms >= 0)
);
CREATE INDEX identity_http_access_logs_time ON identity.http_access_logs (occurred_at);

