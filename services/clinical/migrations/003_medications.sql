BEGIN;

CREATE TABLE clinical.medications (
    id uuid PRIMARY KEY,
    code text NOT NULL CHECK (btrim(code) <> ''),
    name text NOT NULL CHECK (btrim(name) <> ''),
    presentation text,
    active boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX medications_code_unique ON clinical.medications (upper(btrim(code)));

COMMIT;
