package clinical

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
)

var (
	ErrInvalidMedication  = errors.New("invalid medication")
	ErrMedicationNotFound = errors.New("medication not found")
	ErrMedicationArchived = errors.New("medication archived")
	ErrMedicationCodeUsed = errors.New("medication code in use")
)

type Medication struct {
	ID           string    `json:"id"`
	Code         string    `json:"code"`
	Name         string    `json:"name"`
	Presentation *string   `json:"presentation"`
	Active       bool      `json:"active"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

type medicationInput struct {
	Code         string  `json:"code"`
	Name         string  `json:"name"`
	Presentation *string `json:"presentation"`
}

func saveMedication(ctx context.Context, store Store, actor Actor, id string, input medicationInput) (Medication, error) {
	code, name := strings.ToUpper(strings.TrimSpace(input.Code)), strings.TrimSpace(input.Name)
	if code == "" || name == "" {
		return Medication{}, ErrInvalidMedication
	}
	var presentation *string
	if input.Presentation != nil {
		if value := strings.TrimSpace(*input.Presentation); value != "" {
			presentation = &value
		}
	}
	action := "update"
	if id == "" {
		id = uuid.NewString()
		action = "create"
	}
	medication := Medication{ID: id, Code: code, Name: name, Presentation: presentation, Active: true,
		UpdatedAt: time.Now().UTC().Truncate(time.Microsecond)}
	return medication, mutateMedication(ctx, store, actor, medication, action)
}

func archiveMedication(ctx context.Context, store Store, actor Actor, id string) error {
	medication := Medication{ID: id, UpdatedAt: time.Now().UTC().Truncate(time.Microsecond)}
	return mutateMedication(ctx, store, actor, medication, "archive")
}

func mutateMedication(ctx context.Context, store Store, actor Actor, medication Medication, action string) error {
	return store.InTransaction(ctx, func(tx StoreTx) error {
		var err error
		switch action {
		case "create":
			err = tx.InsertMedication(ctx, medication)
		case "update":
			err = tx.UpdateMedication(ctx, medication)
		case "archive":
			err = tx.ArchiveMedication(ctx, medication.ID, medication.UpdatedAt)
			if errors.Is(err, ErrMedicationArchived) {
				return nil
			}
		default:
			return ErrInvalidMedication
		}
		if err != nil {
			return err
		}
		return tx.InsertAudit(ctx, actor, AuditEvent{
			OperationID: uuid.NewString(), ResourceType: "medication", ResourceID: medication.ID,
			Action: action, OccurredAt: medication.UpdatedAt,
		})
	})
}
