package clinical

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PostgresStore struct {
	Pool *pgxpool.Pool
}

func (store PostgresStore) InTransaction(ctx context.Context, execute func(StoreTx) error) error {
	transaction, err := store.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return err
	}
	defer transaction.Rollback(context.Background())
	if err := execute(postgresTx{transaction}); err != nil {
		return err
	}
	return transaction.Commit(ctx)
}

type postgresTx struct {
	tx pgx.Tx
}

func (p postgresTx) ReserveReceipt(ctx context.Context, actor Actor, receipt StoredReceipt) (bool, error) {
	result := receipt.Result
	tag, err := p.tx.Exec(ctx, `
		INSERT INTO clinical.sync_receipts
			(device_id, operation_id, professional_id, request_hash, outcome, resource_id, resulting_version)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (device_id, operation_id) DO NOTHING`,
		actor.DeviceID, result.OperationID, receipt.ProfessionalID, receipt.RequestHash,
		result.Status, result.ResourceID, result.Version)
	return tag.RowsAffected() == 1, err
}

func (p postgresTx) ReadReceipt(ctx context.Context, actor Actor, operationID string) (StoredReceipt, error) {
	receipt := StoredReceipt{Result: Receipt{OperationID: operationID}}
	err := p.tx.QueryRow(ctx, `
		SELECT professional_id::text, request_hash, outcome, resource_id::text, resulting_version
		FROM clinical.sync_receipts WHERE device_id = $1 AND operation_id = $2`,
		actor.DeviceID, operationID).Scan(&receipt.ProfessionalID, &receipt.RequestHash,
		&receipt.Result.Status, &receipt.Result.ResourceID, &receipt.Result.Version)
	return receipt, err
}

func (p postgresTx) InsertPerson(ctx context.Context, operation Operation) error {
	tag, err := p.tx.Exec(ctx, `
		INSERT INTO clinical.people (id, identification_status, full_name, created_at)
		VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
		operation.ResourceID, operation.Payload.IdentificationStatus, operation.Payload.FullName, operation.CreatedAt)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrPersonExists
	}
	return err
}

func (p postgresTx) UpdateIdentification(ctx context.Context, operation Operation) error {
	payload := operation.Payload
	tag, err := p.tx.Exec(ctx, `
		UPDATE clinical.people SET
			identification_status = $2, full_name = $3, birth_date = $4::text::date,
			document_kind = $5, document_number = $6, version = version + 1, updated_at = now()
		WHERE id = $1 AND version = $7`, operation.ResourceID, payload.IdentificationStatus,
		payload.FullName, payload.BirthDate, payload.DocumentKind, payload.DocumentNumber, operation.BaseVersion)
	var databaseError *pgconn.PgError
	if errors.As(err, &databaseError) && databaseError.Code == "23505" &&
		databaseError.ConstraintName == "people_document_kind_document_number_key" {
		return ErrDocumentExists
	}
	if err == nil && tag.RowsAffected() == 0 {
		return ErrVersionConflict
	}
	return err
}

func (p postgresTx) InsertAudit(ctx context.Context, actor Actor, operation Operation) error {
	_, err := p.tx.Exec(ctx, `
		INSERT INTO clinical.audit_events
			(actor_id, device_id, action, resource_type, resource_id, operation_id, occurred_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		actor.ProfessionalID, actor.DeviceID, operation.Action, operation.ResourceType,
		operation.ResourceID, operation.OperationID, operation.CreatedAt)
	return err
}

func (p postgresTx) InsertConflict(ctx context.Context, actor Actor, operation Operation, reason string) error {
	_, err := p.tx.Exec(ctx, `
		INSERT INTO clinical.sync_conflicts
			(device_id, operation_id, professional_id, resource_id, base_version, reason, occurred_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (device_id, operation_id) DO NOTHING`,
		actor.DeviceID, operation.OperationID, actor.ProfessionalID, operation.ResourceID,
		operation.BaseVersion, reason, operation.CreatedAt)
	return err
}
