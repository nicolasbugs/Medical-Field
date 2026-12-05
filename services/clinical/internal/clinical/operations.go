package clinical

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
)

var (
	ErrUnauthorized     = errors.New("unauthorized")
	ErrForbidden        = errors.New("forbidden")
	ErrPersonExists     = errors.New("person exists")
	ErrInvalidOperation = errors.New("invalid operation")
	ErrOperationReused  = errors.New("operation reused")
	ErrVersionConflict  = errors.New("version conflict")
	ErrDocumentExists   = errors.New("document exists")
)

type Actor struct {
	ProfessionalID      string
	DeviceID            string
	CanReadClinical     bool
	CanSyncClinical     bool
	CanWriteMedications bool
}

type PersonPayload struct {
	ID                   string  `json:"id"`
	IdentificationStatus string  `json:"identificationStatus"`
	FullName             *string `json:"fullName"`
	BirthDate            *string `json:"birthDate,omitempty"`
	DocumentKind         *string `json:"documentKind,omitempty"`
	DocumentNumber       *string `json:"documentNumber,omitempty"`
}

type Operation struct {
	OperationID  string        `json:"operationId"`
	ResourceType string        `json:"resourceType"`
	ResourceID   string        `json:"resourceId"`
	Action       string        `json:"action"`
	Payload      PersonPayload `json:"payload"`
	BaseVersion  *int          `json:"baseVersion"`
	CreatedAt    time.Time     `json:"createdAt"`
}

type Receipt struct {
	OperationID string `json:"operationId"`
	ResourceID  string `json:"resourceId"`
	Status      string `json:"status"`
	Version     int    `json:"version"`
}

type StoredReceipt struct {
	ProfessionalID string
	RequestHash    string
	Result         Receipt
}

type AuditEvent struct {
	OperationID  string
	ResourceType string
	ResourceID   string
	Action       string
	OccurredAt   time.Time
}

type StoreTx interface {
	ReserveReceipt(context.Context, Actor, StoredReceipt) (bool, error)
	ReadReceipt(context.Context, Actor, string) (StoredReceipt, error)
	InsertPerson(context.Context, Operation) error
	UpdateIdentification(context.Context, Operation) error
	InsertAudit(context.Context, Actor, AuditEvent) error
	InsertConflict(context.Context, Actor, Operation, string) error
	InsertMedication(context.Context, Medication) error
	UpdateMedication(context.Context, Medication) error
	ArchiveMedication(context.Context, string, time.Time) error
	InsertClinicalEntry(context.Context, Actor, Operation, clinicalEntry) error
}

type Store interface {
	InTransaction(context.Context, func(StoreTx) error) error
	ListActiveMedications(context.Context) ([]Medication, error)
	ReadMedication(context.Context, string) (Medication, error)
}

func isID(value string) bool {
	id, err := uuid.Parse(value)
	return err == nil && id != uuid.Nil && id.String() == value
}

var identificationNumber = regexp.MustCompile(`^[A-Z0-9]+$`)
var cpfNumber = regexp.MustCompile(`^[0-9]{11}$`)

func validateOperation(operation *Operation) (int, error) {
	if !isID(operation.OperationID) || !isID(operation.ResourceID) || operation.Payload.ID != operation.ResourceID ||
		operation.ResourceType != "person" || operation.CreatedAt.IsZero() ||
		(operation.Payload.FullName != nil && strings.TrimSpace(*operation.Payload.FullName) == "") {
		return 0, ErrInvalidOperation
	}
	if operation.Action == "create" && operation.BaseVersion == nil && operation.Payload.IdentificationStatus == "pending" &&
		operation.Payload.BirthDate == nil && operation.Payload.DocumentKind == nil && operation.Payload.DocumentNumber == nil {
		return 1, nil
	}
	if operation.Action != "update-identification" || operation.BaseVersion == nil || *operation.BaseVersion < 1 || *operation.BaseVersion >= math.MaxInt32 {
		return 0, ErrInvalidOperation
	}
	if err := validateIdentification(&operation.Payload); err != nil {
		return 0, err
	}
	return *operation.BaseVersion + 1, nil
}

func validateIdentification(payload *PersonPayload) error {
	if payload.BirthDate != nil {
		date, err := time.Parse(time.DateOnly, *payload.BirthDate)
		if err != nil || date.Year() < 1 || date.Format(time.DateOnly) != *payload.BirthDate {
			return ErrInvalidOperation
		}
	}
	if (payload.DocumentKind == nil) != (payload.DocumentNumber == nil) {
		return ErrInvalidOperation
	}
	if payload.DocumentKind != nil {
		normalized := strings.Map(func(r rune) rune {
			if unicode.IsSpace(r) || r == '.' || r == '-' {
				return -1
			}
			return unicode.ToUpper(r)
		}, *payload.DocumentNumber)
		kind := *payload.DocumentKind
		if (kind == "cpf" && !cpfNumber.MatchString(normalized)) ||
			((kind == "rg" || kind == "passport") && !identificationNumber.MatchString(normalized)) ||
			(kind != "cpf" && kind != "rg" && kind != "passport") {
			return ErrInvalidOperation
		}
		payload.DocumentNumber = &normalized
	}
	status := "pending"
	if payload.FullName != nil && payload.BirthDate != nil && payload.DocumentNumber != nil {
		status = "identified"
	}
	if payload.IdentificationStatus != status {
		return ErrInvalidOperation
	}
	return nil
}

func applyOperation(ctx context.Context, store Store, actor Actor, operation Operation) (Receipt, error) {
	version, err := validateOperation(&operation)
	if err != nil {
		return Receipt{}, err
	}

	operation.CreatedAt = operation.CreatedAt.UTC()
	serialized, err := json.Marshal(operation)
	if err != nil {
		return Receipt{}, ErrInvalidOperation
	}
	result, err := confirmOperation(ctx, store, actor, operation, serialized, version, func(tx StoreTx) error {
		if operation.Action == "create" {
			return tx.InsertPerson(ctx, operation)
		}
		return tx.UpdateIdentification(ctx, operation)
	})
	if errors.Is(err, ErrVersionConflict) || errors.Is(err, ErrDocumentExists) {
		reason := "version_conflict"
		if errors.Is(err, ErrDocumentExists) {
			reason = "document_exists"
		}
		if conflictErr := store.InTransaction(ctx, func(tx StoreTx) error {
			return tx.InsertConflict(ctx, actor, operation, reason)
		}); conflictErr != nil {
			return Receipt{}, conflictErr
		}
	}
	return result, err
}

func confirmOperation(ctx context.Context, store Store, actor Actor, operation Operation, serialized []byte, version int, save func(StoreTx) error) (Receipt, error) {
	checksum := sha256.Sum256(serialized)
	proposed := StoredReceipt{
		ProfessionalID: actor.ProfessionalID,
		RequestHash:    hex.EncodeToString(checksum[:]),
		Result:         Receipt{OperationID: operation.OperationID, ResourceID: operation.ResourceID, Status: "confirmed", Version: version},
	}
	result := proposed.Result
	err := store.InTransaction(ctx, func(tx StoreTx) error {
		reserved, err := tx.ReserveReceipt(ctx, actor, proposed)
		if err != nil {
			return err
		}
		if !reserved {
			stored, err := tx.ReadReceipt(ctx, actor, operation.OperationID)
			if err != nil {
				return err
			}
			if stored.ProfessionalID != actor.ProfessionalID {
				return ErrForbidden
			}
			if stored.RequestHash != proposed.RequestHash {
				return ErrOperationReused
			}
			result = stored.Result
			return nil
		}
		if err := save(tx); err != nil {
			return err
		}
		return tx.InsertAudit(ctx, actor, AuditEvent{
			OperationID: operation.OperationID, ResourceType: operation.ResourceType, ResourceID: operation.ResourceID,
			Action: operation.Action, OccurredAt: operation.CreatedAt,
		})
	})
	return result, err
}
