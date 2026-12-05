package clinical

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func (store PostgresStore) ListConfirmedEncounters(ctx context.Context, _ Actor) ([]EncounterSummary, error) {
	rows, err := store.Pool.Query(ctx, `
		SELECT encounters.id::text, encounters.medical_record_id::text, people.id::text,
			people.full_name, people.identification_status, encounters.occurred_at
		FROM clinical.encounters AS encounters
	JOIN clinical.medical_records AS records ON records.id = encounters.medical_record_id
		JOIN clinical.people ON people.id = records.person_id
		ORDER BY encounters.occurred_at DESC, encounters.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	encounters := make([]EncounterSummary, 0)
	for rows.Next() {
		var encounter EncounterSummary
		if err := rows.Scan(&encounter.ID, &encounter.MedicalRecordID, &encounter.PersonID,
			&encounter.PersonName, &encounter.IdentificationStatus, &encounter.OccurredAt); err != nil {
			return nil, err
		}
		encounters = append(encounters, encounter)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return encounters, nil
}

func (store PostgresStore) ReadConfirmedEncounter(ctx context.Context, id string) (EncounterDetails, error) {
	var encounter EncounterDetails
	var assessments, triage, administrations []byte
	err := store.Pool.QueryRow(ctx, `
		SELECT encounters.id::text, encounters.medical_record_id::text, encounters.professional_id::text,
			encounters.occurred_at, encounters.status, encounters.notes, encounters.version,
			people.id::text, people.identification_status, people.full_name,
			to_char(people.birth_date, 'YYYY-MM-DD'), people.document_kind, people.document_number,
			COALESCE((SELECT json_agg(json_build_object(
				'id', assessments.id::text, 'observedAt', assessments.observed_at,
				'systolic', assessments.systolic, 'diastolic', assessments.diastolic,
				'heartRate', assessments.heart_rate, 'respiratoryRate', assessments.respiratory_rate,
				'oxygenSaturation', assessments.oxygen_saturation, 'temperature', assessments.temperature,
				'glasgowEye', assessments.glasgow_eye, 'glasgowVerbal', assessments.glasgow_verbal,
				'glasgowMotor', assessments.glasgow_motor) ORDER BY assessments.observed_at)
				FROM clinical.assessments WHERE assessments.encounter_id = encounters.id), '[]'::json),
			COALESCE((SELECT json_agg(json_build_object(
				'id', triage_assessments.id::text, 'protocolCode', triage_assessments.protocol_code,
				'classificationCode', triage_assessments.classification_code,
				'assessedAt', triage_assessments.assessed_at) ORDER BY triage_assessments.assessed_at)
				FROM clinical.triage_assessments WHERE triage_assessments.encounter_id = encounters.id), '[]'::json),
			COALESCE((SELECT json_agg(json_build_object(
				'id', medication_administrations.id::text, 'medicationId', medication_administrations.medication_id::text,
				'medicationLabel', medication_administrations.medication_label, 'quantity', medication_administrations.quantity,
				'unit', medication_administrations.unit, 'route', medication_administrations.route,
				'administeredAt', medication_administrations.administered_at)
				ORDER BY medication_administrations.administered_at)
				FROM clinical.medication_administrations WHERE medication_administrations.encounter_id = encounters.id), '[]'::json)
		FROM clinical.encounters AS encounters
		JOIN clinical.medical_records AS records ON records.id = encounters.medical_record_id
		JOIN clinical.people ON people.id = records.person_id
		WHERE encounters.id = $1`, id).Scan(
		&encounter.ID, &encounter.MedicalRecordID, &encounter.ProfessionalID, &encounter.OccurredAt,
		&encounter.Status, &encounter.Notes, &encounter.Version,
		&encounter.Person.ID, &encounter.Person.IdentificationStatus, &encounter.Person.FullName,
		&encounter.Person.BirthDate, &encounter.Person.DocumentKind, &encounter.Person.DocumentNumber,
		&assessments, &triage, &administrations)
	if errors.Is(err, pgx.ErrNoRows) {
		return EncounterDetails{}, ErrEncounterNotFound
	}
	if err != nil {
		return EncounterDetails{}, err
	}
	if err := json.Unmarshal(assessments, &encounter.Assessments); err != nil {
		return EncounterDetails{}, err
	}
	if err := json.Unmarshal(triage, &encounter.TriageAssessments); err != nil {
		return EncounterDetails{}, err
	}
	if err := json.Unmarshal(administrations, &encounter.MedicationAdministrations); err != nil {
		return EncounterDetails{}, err
	}
	return encounter, nil
}

func (p postgresTx) InsertClinicalEntry(ctx context.Context, actor Actor, operation Operation, entry clinicalEntry) error {
	var statement string
	var values []any
	switch input := entry.(type) {
	case *recordInput:
		statement = `INSERT INTO clinical.medical_records (id, person_id, created_at) VALUES ($1, $2, $3)`
		values = []any{input.ID, input.PersonID, operation.CreatedAt}
	case *encounterInput:
		statement = `INSERT INTO clinical.encounters (id, medical_record_id, professional_id, occurred_at, notes) VALUES ($1, $2, $3, $4, $5)`
		values = []any{input.ID, input.MedicalRecordID, actor.ProfessionalID, input.OccurredAt, input.Notes}
	case *assessmentInput:
		statement = `INSERT INTO clinical.assessments (id, encounter_id, observed_at, recorded_by,
			systolic, diastolic, heart_rate, respiratory_rate, oxygen_saturation, temperature, glasgow_eye, glasgow_verbal, glasgow_motor)
			VALUES ($1, $2, $3, $4, $5::text::numeric, $6::text::numeric, $7::text::numeric, $8::text::numeric,
			$9::text::numeric, $10::text::numeric, $11, $12, $13)`
		values = []any{input.ID, input.EncounterID, input.ObservedAt, actor.ProfessionalID, decimalText(input.Systolic),
			decimalText(input.Diastolic), decimalText(input.HeartRate), decimalText(input.RespiratoryRate),
			decimalText(input.OxygenSaturation), decimalText(input.Temperature), input.GlasgowEye, input.GlasgowVerbal, input.GlasgowMotor}
	case *triageInput:
		statement = `INSERT INTO clinical.triage_assessments (id, encounter_id, protocol_code, classification_code, assessed_at, recorded_by)
			VALUES ($1, $2, $3, $4, $5, $6)`
		values = []any{input.ID, input.EncounterID, input.ProtocolCode, input.ClassificationCode, input.AssessedAt, actor.ProfessionalID}
	case *administrationInput:
		statement = `INSERT INTO clinical.medication_administrations (id, encounter_id, medication_id, medication_label,
			quantity, unit, route, administered_at, recorded_by) VALUES ($1, $2, $3, $4, $5::text::numeric, $6, $7, $8, $9)`
		values = []any{input.ID, input.EncounterID, input.MedicationID, input.MedicationLabel, decimalText(&input.Quantity),
			input.Unit, input.Route, input.AdministeredAt, actor.ProfessionalID}
	default:
		return ErrInvalidOperation
	}
	_, err := p.tx.Exec(ctx, statement, values...)
	var databaseError *pgconn.PgError
	if errors.As(err, &databaseError) {
		switch databaseError.Code {
		case "23503":
			return ErrClinicalDependency
		case "23505":
			return ErrClinicalEntryExists
		}
	}
	return err
}

func decimalText(value *float64) any {
	if value == nil {
		return nil
	}
	return strconv.FormatFloat(*value, 'f', -1, 64)
}
