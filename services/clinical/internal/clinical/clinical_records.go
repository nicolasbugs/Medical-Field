package clinical

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

var (
	ErrClinicalDependency  = errors.New("clinical dependency unavailable")
	ErrClinicalEntryExists = errors.New("clinical entry exists")
)

type entryID struct {
	ID string `json:"id"`
}

func (id entryID) resourceID() string { return id.ID }

type clinicalEntry interface {
	resourceID() string
	valid() bool
}

type recordInput struct {
	entryID
	PersonID string `json:"personId"`
}

func (input recordInput) valid() bool { return isID(input.PersonID) }

type encounterInput struct {
	entryID
	MedicalRecordID string    `json:"medicalRecordId"`
	OccurredAt      time.Time `json:"occurredAt"`
	Notes           *string   `json:"notes,omitempty"`
}

func (input encounterInput) valid() bool {
	return isID(input.MedicalRecordID) && !input.OccurredAt.IsZero()
}

type assessmentInput struct {
	entryID
	EncounterID      string    `json:"encounterId"`
	ObservedAt       time.Time `json:"observedAt"`
	Systolic         *float64  `json:"systolic,omitempty"`
	Diastolic        *float64  `json:"diastolic,omitempty"`
	HeartRate        *float64  `json:"heartRate,omitempty"`
	RespiratoryRate  *float64  `json:"respiratoryRate,omitempty"`
	OxygenSaturation *float64  `json:"oxygenSaturation,omitempty"`
	Temperature      *float64  `json:"temperature,omitempty"`
	GlasgowEye       *int32    `json:"glasgowEye,omitempty"`
	GlasgowVerbal    *int32    `json:"glasgowVerbal,omitempty"`
	GlasgowMotor     *int32    `json:"glasgowMotor,omitempty"`
}

func (input assessmentInput) valid() bool {
	if !isID(input.EncounterID) || input.ObservedAt.IsZero() {
		return false
	}
	count := 0
	for _, value := range []*float64{input.Systolic, input.Diastolic, input.HeartRate, input.RespiratoryRate, input.OxygenSaturation} {
		if value != nil {
			if *value < 0 {
				return false
			}
			count++
		}
	}
	components := [...]struct {
		value   *int32
		maximum int32
	}{{input.GlasgowEye, 4}, {input.GlasgowVerbal, 5}, {input.GlasgowMotor, 6}}
	for _, component := range components {
		if value := component.value; value != nil {
			if *value < 1 || *value > component.maximum {
				return false
			}
			count++
		}
	}
	if input.Temperature != nil {
		if !(*input.Temperature >= 0 && *input.Temperature <= 100) {
			return false
		}
		count++
	}
	return count > 0
}

type triageInput struct {
	entryID
	EncounterID        string    `json:"encounterId"`
	AssessedAt         time.Time `json:"assessedAt"`
	ProtocolCode       string    `json:"protocolCode"`
	ClassificationCode string    `json:"classificationCode"`
}

func (input triageInput) valid() bool {
	return isID(input.EncounterID) && !input.AssessedAt.IsZero() &&
		(input.ProtocolCode == "Manchester" || input.ProtocolCode == "START") && strings.TrimSpace(input.ClassificationCode) != ""
}

type administrationInput struct {
	entryID
	EncounterID     string    `json:"encounterId"`
	MedicationID    string    `json:"medicationId"`
	MedicationLabel string    `json:"medicationLabel"`
	Quantity        float64   `json:"quantity"`
	Unit            string    `json:"unit"`
	Route           string    `json:"route"`
	AdministeredAt  time.Time `json:"administeredAt"`
}

func (input administrationInput) valid() bool {
	return isID(input.EncounterID) && isID(input.MedicationID) && !input.AdministeredAt.IsZero() && input.Quantity > 0 &&
		strings.TrimSpace(input.MedicationLabel) != "" && strings.TrimSpace(input.Unit) != "" && strings.TrimSpace(input.Route) != ""
}

func applyClinicalOperation(ctx context.Context, store Store, actor Actor, operation Operation, raw json.RawMessage) (Receipt, error) {
	if !isID(operation.OperationID) || !isID(operation.ResourceID) || operation.Action != "create" ||
		operation.BaseVersion != nil || operation.CreatedAt.IsZero() {
		return Receipt{}, ErrInvalidOperation
	}
	var entry clinicalEntry
	switch operation.ResourceType {
	case "medical-record":
		entry = new(recordInput)
	case "encounter":
		entry = new(encounterInput)
	case "assessment":
		entry = new(assessmentInput)
	case "triage-assessment":
		entry = new(triageInput)
	case "medication-administration":
		entry = new(administrationInput)
	default:
		return Receipt{}, ErrInvalidOperation
	}
	if !decodeStrictJSON(bytes.NewReader(raw), entry) || entry.resourceID() != operation.ResourceID || !entry.valid() {
		return Receipt{}, ErrInvalidOperation
	}
	operation.CreatedAt = operation.CreatedAt.UTC()
	serialized, err := json.Marshal(struct {
		Operation
		Payload clinicalEntry `json:"payload"`
	}{operation, entry})
	if err != nil {
		return Receipt{}, ErrInvalidOperation
	}
	return confirmOperation(ctx, store, actor, operation, serialized, 1, func(tx StoreTx) error {
		return tx.InsertClinicalEntry(ctx, actor, operation, entry)
	})
}
