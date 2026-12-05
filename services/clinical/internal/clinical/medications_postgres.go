package clinical

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func (store PostgresStore) ListActiveMedications(ctx context.Context) ([]Medication, error) {
	rows, err := store.Pool.Query(ctx, `SELECT id::text, code, name, presentation, active, updated_at
		FROM clinical.medications WHERE active ORDER BY upper(code), id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	medications := make([]Medication, 0)
	for rows.Next() {
		medication, err := scanMedication(rows)
		if err != nil {
			return nil, err
		}
		medications = append(medications, medication)
	}
	return medications, rows.Err()
}

func (store PostgresStore) ReadMedication(ctx context.Context, id string) (Medication, error) {
	row := store.Pool.QueryRow(ctx, `SELECT id::text, code, name, presentation, active, updated_at
		FROM clinical.medications WHERE id = $1`, id)
	return scanMedication(row)
}

func scanMedication(row pgx.Row) (Medication, error) {
	var item Medication
	err := row.Scan(&item.ID, &item.Code, &item.Name, &item.Presentation, &item.Active, &item.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Medication{}, ErrMedicationNotFound
	}
	item.UpdatedAt = item.UpdatedAt.UTC()
	return item, err
}

func (p postgresTx) InsertMedication(ctx context.Context, medication Medication) error {
	_, err := p.tx.Exec(ctx, `INSERT INTO clinical.medications (id, code, name, presentation, updated_at)
		VALUES ($1, $2, $3, $4, $5)`, medication.ID, medication.Code, medication.Name, medication.Presentation, medication.UpdatedAt)
	return medicationWriteError(err)
}

func (p postgresTx) UpdateMedication(ctx context.Context, medication Medication) error {
	command, err := p.tx.Exec(ctx, `UPDATE clinical.medications
		SET code = $2, name = $3, presentation = $4, updated_at = $5 WHERE id = $1 AND active`,
		medication.ID, medication.Code, medication.Name, medication.Presentation, medication.UpdatedAt)
	if err == nil && command.RowsAffected() == 0 {
		return p.unavailableMedication(ctx, medication.ID)
	}
	return medicationWriteError(err)
}

func (p postgresTx) ArchiveMedication(ctx context.Context, id string, when time.Time) error {
	command, err := p.tx.Exec(ctx, `UPDATE clinical.medications SET active = false, updated_at = $2
		WHERE id = $1 AND active`, id, when)
	if err == nil && command.RowsAffected() == 0 {
		return p.unavailableMedication(ctx, id)
	}
	return err
}

func (p postgresTx) unavailableMedication(ctx context.Context, id string) error {
	var exists int
	err := p.tx.QueryRow(ctx, `SELECT 1 FROM clinical.medications WHERE id = $1`, id).Scan(&exists)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrMedicationNotFound
	}
	if err != nil {
		return err
	}
	return ErrMedicationArchived
}

func medicationWriteError(err error) error {
	var databaseError *pgconn.PgError
	if errors.As(err, &databaseError) && databaseError.Code == "23505" && databaseError.ConstraintName == "medications_code_unique" {
		return ErrMedicationCodeUsed
	}
	return err
}
