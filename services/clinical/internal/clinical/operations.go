package clinical

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
)

var (
	ErrUnauthorized     = errors.New("unauthorized")
	ErrForbidden        = errors.New("forbidden")
	ErrPersonExists     = errors.New("person exists")
	ErrInvalidOperation = errors.New("invalid operation")
	ErrOperationReused  = errors.New("operation reused")
)

type Actor struct {
	ProfessionalID string
	DeviceID       string
}

type PersonPayload struct {
	ID                   string  `json:"id"`
	IdentificationStatus string  `json:"identificationStatus"`
	FullName             *string `json:"fullName"`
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

type StoreTx interface {
	ReserveReceipt(context.Context, Actor, StoredReceipt) (bool, error)
	ReadReceipt(context.Context, Actor, string) (StoredReceipt, error)
	InsertPerson(context.Context, Operation) error
	InsertAudit(context.Context, Actor, Operation) error
}

type Store interface {
	InTransaction(context.Context, func(StoreTx) error) error
}

func isID(value string) bool {
	id, err := uuid.Parse(value)
	return err == nil && id != uuid.Nil && id.String() == value
}

func applyOperation(ctx context.Context, store Store, actor Actor, operation Operation) (Receipt, error) {
	if !isID(operation.OperationID) || !isID(operation.ResourceID) || operation.Payload.ID != operation.ResourceID ||
		operation.Action != "create" || operation.ResourceType != "person" || operation.BaseVersion != nil ||
		operation.Payload.IdentificationStatus != "pending" || operation.CreatedAt.IsZero() ||
		(operation.Payload.FullName != nil && strings.TrimSpace(*operation.Payload.FullName) == "") {
		return Receipt{}, ErrInvalidOperation
	}

	operation.CreatedAt = operation.CreatedAt.UTC()
	serialized, err := json.Marshal(operation)
	if err != nil {
		return Receipt{}, ErrInvalidOperation
	}
	checksum := sha256.Sum256(serialized)
	proposed := StoredReceipt{
		ProfessionalID: actor.ProfessionalID,
		RequestHash:    hex.EncodeToString(checksum[:]),
		Result:         Receipt{OperationID: operation.OperationID, ResourceID: operation.ResourceID, Status: "confirmed", Version: 1},
	}
	result := proposed.Result
	err = store.InTransaction(ctx, func(tx StoreTx) error {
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
		if err := tx.InsertPerson(ctx, operation); err != nil {
			return err
		}
		return tx.InsertAudit(ctx, actor, operation)
	})
	return result, err
}
