package clinical

import (
	"context"
	"errors"
	"strconv"

	"github.com/jackc/pgx/v5/pgconn"
)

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
