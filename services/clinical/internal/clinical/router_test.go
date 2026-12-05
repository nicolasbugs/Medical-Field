package clinical

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

var deviceID = "11111111-1111-4111-8111-111111111111"
var firstActor = Actor{"22222222-2222-4222-8222-222222222222", deviceID}
var secondActor = Actor{"33333333-3333-4333-8333-333333333333", deviceID}
var personID = "44444444-4444-4444-8444-444444444444"
var operationID = "55555555-5555-4555-8555-555555555555"

func provisionalCreation() Operation {
	return Operation{
		OperationID: operationID, ResourceType: "person", ResourceID: personID, Action: "create",
		Payload:   PersonPayload{ID: personID, IdentificationStatus: "pending"},
		CreatedAt: time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC),
	}
}

func verifyTestToken(_ context.Context, token string) (Actor, error) {
	switch token {
	case "first":
		return firstActor, nil
	case "second":
		return secondActor, nil
	case "unscoped":
		return Actor{}, ErrForbidden
	default:
		return Actor{}, ErrUnauthorized
	}
}

type memoryTx struct {
	receipts map[[2]string]StoredReceipt
	people   map[string]PersonPayload
	audit    []Actor
	auditErr error
}

func newMemoryStore() *memoryTx {
	return &memoryTx{receipts: make(map[[2]string]StoredReceipt), people: make(map[string]PersonPayload)}
}

func (m *memoryTx) InTransaction(_ context.Context, execute func(StoreTx) error) error {
	tx := &memoryTx{maps.Clone(m.receipts), maps.Clone(m.people), append([]Actor(nil), m.audit...), m.auditErr}
	if err := execute(tx); err != nil {
		return err
	}
	m.receipts, m.people, m.audit = tx.receipts, tx.people, tx.audit
	return nil
}

func (m *memoryTx) ReserveReceipt(_ context.Context, actor Actor, receipt StoredReceipt) (bool, error) {
	key := [2]string{actor.DeviceID, receipt.Result.OperationID}
	if _, exists := m.receipts[key]; exists {
		return false, nil
	}
	m.receipts[key] = receipt
	return true, nil
}

func (m *memoryTx) ReadReceipt(_ context.Context, actor Actor, operationID string) (StoredReceipt, error) {
	return m.receipts[[2]string{actor.DeviceID, operationID}], nil
}

func (m *memoryTx) InsertPerson(_ context.Context, operation Operation) error {
	if _, exists := m.people[operation.ResourceID]; exists {
		return ErrPersonExists
	}
	m.people[operation.ResourceID] = operation.Payload
	return nil
}

func (m *memoryTx) InsertAudit(_ context.Context, actor Actor, _ Operation) error {
	if m.auditErr != nil {
		return m.auditErr
	}
	m.audit = append(m.audit, actor)
	return nil
}

func postOperation(t *testing.T, router http.Handler, token string, operation Operation) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(operation)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/sync/operations", bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}

func expectStatus(t *testing.T, response *httptest.ResponseRecorder, expected int) {
	t.Helper()
	if response.Code != expected {
		t.Fatalf("status = %d, want %d, response = %s", response.Code, expected, response.Body.String())
	}
}

func TestProvisionalPersonReplay(t *testing.T) {
	store := newMemoryStore()
	var logs bytes.Buffer
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(&logs, nil)), "")
	operation := provisionalCreation()
	name := "Pessoa Sintética"
	operation.Payload.FullName = &name
	first := postOperation(t, router, "first", operation)
	expectStatus(t, first, http.StatusOK)
	replay := postOperation(t, router, "first", operation)
	expectStatus(t, replay, http.StatusOK)
	if first.Body.String() != replay.Body.String() {
		t.Fatalf("replay differs: %s vs %s", first.Body, replay.Body)
	}
	var receipt Receipt
	if err := json.Unmarshal(first.Body.Bytes(), &receipt); err != nil {
		t.Fatal(err)
	}
	if receipt != (Receipt{operationID, personID, "confirmed", 1}) {
		t.Fatalf("unexpected receipt: %+v", receipt)
	}
	if len(store.people) != 1 || len(store.receipts) != 1 || len(store.audit) != 1 || store.audit[0] != firstActor {
		t.Fatalf("expected one saved person, receipt and audit, got %+v", store)
	}

	for _, row := range strings.Split(strings.TrimSpace(logs.String()), "\n") {
		var event map[string]any
		if err := json.Unmarshal([]byte(row), &event); err != nil {
			t.Fatal(err)
		}
		for _, field := range []string{"time", "client_ip", "professional_id", "method", "route", "status", "duration_ms"} {
			if _, ok := event[field]; !ok {
				t.Errorf("missing access log field %s", field)
			}
		}
	}
	if strings.Contains(logs.String(), name) || strings.Contains(logs.String(), "Bearer ") {
		t.Fatal("access logs must exclude clinical payload and credentials")
	}
}

func TestSyncRejectsInvalidAuthAndReceiptReuse(t *testing.T) {
	store := newMemoryStore()
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	operation := provisionalCreation()
	expectStatus(t, postOperation(t, router, "", operation), http.StatusUnauthorized)
	expectStatus(t, postOperation(t, router, "unscoped", operation), http.StatusForbidden)
	expectStatus(t, postOperation(t, router, "first", operation), http.StatusOK)
	expectStatus(t, postOperation(t, router, "second", operation), http.StatusForbidden)
	changedName := "Outro Nome Sintético"
	operation.Payload.FullName = &changedName
	expectStatus(t, postOperation(t, router, "first", operation), http.StatusConflict)
	operation.OperationID = "66666666-6666-4666-8666-666666666666"
	expectStatus(t, postOperation(t, router, "first", operation), http.StatusConflict)
	if len(store.people) != 1 || len(store.receipts) != 1 || len(store.audit) != 1 {
		t.Fatalf("a rejected operation left writes: %+v", store)
	}
}

func TestSyncRollsBackWhenAuditFails(t *testing.T) {
	store := newMemoryStore()
	store.auditErr = errors.New("audit unavailable")
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	operation := provisionalCreation()
	expectStatus(t, postOperation(t, router, "first", operation), http.StatusInternalServerError)
	if len(store.people) != 0 || len(store.receipts) != 0 || len(store.audit) != 0 {
		t.Fatalf("failed operation left partial writes: %+v", store)
	}
	store.auditErr = nil
	expectStatus(t, postOperation(t, router, "first", operation), http.StatusOK)
}
