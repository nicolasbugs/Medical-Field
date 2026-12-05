BEGIN;

CREATE TABLE clinical.medical_records (
    id uuid PRIMARY KEY,
    person_id uuid NOT NULL UNIQUE REFERENCES clinical.people(id),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clinical.encounters (
    id uuid PRIMARY KEY,
    medical_record_id uuid NOT NULL REFERENCES clinical.medical_records(id),
    professional_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'open',
    notes text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);
CREATE INDEX encounters_record_time ON clinical.encounters (medical_record_id, occurred_at);

CREATE TABLE clinical.assessments (
    id uuid PRIMARY KEY,
    encounter_id uuid NOT NULL REFERENCES clinical.encounters(id),
    observed_at timestamptz NOT NULL,
    recorded_by uuid NOT NULL,
    systolic numeric,
    diastolic numeric,
    heart_rate numeric,
    respiratory_rate numeric,
    oxygen_saturation numeric,
    temperature numeric CHECK (temperature BETWEEN 0 AND 100),
    glasgow_eye integer CHECK (glasgow_eye BETWEEN 1 AND 4),
    glasgow_verbal integer CHECK (glasgow_verbal BETWEEN 1 AND 5),
    glasgow_motor integer CHECK (glasgow_motor BETWEEN 1 AND 6)
);
CREATE INDEX assessments_encounter_time ON clinical.assessments (encounter_id, observed_at);

CREATE TABLE clinical.triage_assessments (
    id uuid PRIMARY KEY,
    encounter_id uuid NOT NULL REFERENCES clinical.encounters(id),
    protocol_code text NOT NULL CHECK (protocol_code IN ('Manchester', 'START')),
    classification_code text NOT NULL CHECK (btrim(classification_code) <> ''),
    assessed_at timestamptz NOT NULL,
    recorded_by uuid NOT NULL
);
CREATE INDEX triage_encounter_time ON clinical.triage_assessments (encounter_id, assessed_at);

CREATE TABLE clinical.medication_administrations (
    id uuid PRIMARY KEY,
    encounter_id uuid NOT NULL REFERENCES clinical.encounters(id),
    medication_id uuid NOT NULL REFERENCES clinical.medications(id),
    medication_label text NOT NULL,
    quantity numeric NOT NULL CHECK (quantity > 0),
    unit text NOT NULL CHECK (btrim(unit) <> ''),
    route text NOT NULL CHECK (btrim(route) <> ''),
    administered_at timestamptz NOT NULL,
    recorded_by uuid NOT NULL
);
CREATE INDEX administrations_encounter_time ON clinical.medication_administrations (encounter_id, administered_at);

-- Receipts now refer to any clinical resource. Domain tables retain their foreign keys.
ALTER TABLE clinical.sync_receipts DROP CONSTRAINT sync_receipts_resource_id_fkey;

COMMIT;
