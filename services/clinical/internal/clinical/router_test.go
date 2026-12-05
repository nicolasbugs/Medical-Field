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
var firstActor = Actor{ProfessionalID: "22222222-2222-4222-8222-222222222222", DeviceID: deviceID,
	CanReadClinical: true, CanSyncClinical: true}
var secondActor = Actor{ProfessionalID: "33333333-3333-4333-8333-333333333333", DeviceID: deviceID,
	CanReadClinical: true, CanSyncClinical: true}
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
	case "catalog-first", "catalog-second":
		actor := firstActor
		if token == "catalog-second" {
			actor = secondActor
		}
		actor.CanWriteMedications = true
		return actor, nil
	case "unscoped":
		return Actor{}, ErrForbidden
	default:
		return Actor{}, ErrUnauthorized
	}
}

type memoryTx struct {
	receipts        map[[2]string]StoredReceipt
	people          map[string]PersonPayload
	versions        map[string]int
	conflicts       map[[2]string]string
	medications     map[string]Medication
	clinicalEntries map[string]clinicalEntry
	audit           []Actor
	auditEvents     []AuditEvent
	auditErr        error
}

func newMemoryStore() *memoryTx {
	return &memoryTx{receipts: make(map[[2]string]StoredReceipt), people: make(map[string]PersonPayload),
		versions: make(map[string]int), conflicts: make(map[[2]string]string), medications: make(map[string]Medication),
		clinicalEntries: make(map[string]clinicalEntry)}
}

func (m *memoryTx) InTransaction(_ context.Context, execute func(StoreTx) error) error {
	tx := &memoryTx{receipts: maps.Clone(m.receipts), people: maps.Clone(m.people), versions: maps.Clone(m.versions),
		conflicts: maps.Clone(m.conflicts), medications: maps.Clone(m.medications), clinicalEntries: maps.Clone(m.clinicalEntries), audit: append([]Actor(nil), m.audit...),
		auditEvents: append([]AuditEvent(nil), m.auditEvents...), auditErr: m.auditErr}
	if err := execute(tx); err != nil {
		return err
	}
	m.receipts, m.people, m.audit = tx.receipts, tx.people, tx.audit
	m.versions, m.conflicts = tx.versions, tx.conflicts
	m.medications, m.auditEvents = tx.medications, tx.auditEvents
	m.clinicalEntries = tx.clinicalEntries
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
	m.versions[operation.ResourceID] = 1
	return nil
}

func (m *memoryTx) UpdateIdentification(_ context.Context, operation Operation) error {
	if m.versions[operation.ResourceID] != *operation.BaseVersion {
		return ErrVersionConflict
	}
	if operation.Payload.DocumentNumber != nil {
		for id, person := range m.people {
			if id != operation.ResourceID && person.DocumentNumber != nil &&
				*person.DocumentKind == *operation.Payload.DocumentKind && *person.DocumentNumber == *operation.Payload.DocumentNumber {
				return ErrDocumentExists
			}
		}
	}
	m.people[operation.ResourceID] = operation.Payload
	m.versions[operation.ResourceID]++
	return nil
}

func (m *memoryTx) InsertConflict(_ context.Context, actor Actor, operation Operation, reason string) error {
	m.conflicts[[2]string{actor.DeviceID, operation.OperationID}] = reason
	return nil
}

func (m *memoryTx) InsertAudit(_ context.Context, actor Actor, event AuditEvent) error {
	if m.auditErr != nil {
		return m.auditErr
	}
	m.audit = append(m.audit, actor)
	m.auditEvents = append(m.auditEvents, event)
	return nil
}

func postOperation(t *testing.T, router http.Handler, token string, operation any) *httptest.ResponseRecorder {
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

func TestIdentificationUpdateChecksVersionAndKeepsAnIdempotentReceipt(t *testing.T) {
	store := newMemoryStore()
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	operation := provisionalCreation()
	expectStatus(t, postOperation(t, router, "first", operation), http.StatusOK)
	version := 1
	operation.OperationID = "66666666-6666-4666-8666-666666666666"
	operation.Action = "update-identification"
	operation.BaseVersion = &version
	name := "Nome Declarado Sintético"
	operation.Payload.FullName = &name
	first := postOperation(t, router, "second", operation)
	expectStatus(t, first, http.StatusOK)
	var receipt Receipt
	if err := json.Unmarshal(first.Body.Bytes(), &receipt); err != nil || receipt.Version != 2 {
		t.Fatalf("expected version 2, got %s", first.Body)
	}
	replay := postOperation(t, router, "second", operation)
	expectStatus(t, replay, http.StatusOK)
	if first.Body.String() != replay.Body.String() {
		t.Fatalf("expected the original receipt, got %s", replay.Body)
	}
	operation.OperationID = "77777777-7777-4777-8777-777777777777"
	stale := postOperation(t, router, "first", operation)
	expectStatus(t, stale, http.StatusConflict)
	if !strings.Contains(stale.Body.String(), `"version_conflict"`) {
		t.Fatalf("expected a version conflict, got %s", stale.Body)
	}
	if store.conflicts[[2]string{firstActor.DeviceID, operation.OperationID}] != "version_conflict" {
		t.Fatal("expected conflict metadata for the stale operation")
	}
	savedName := store.people[personID].FullName
	if len(store.receipts) != 2 || len(store.audit) != 2 || store.audit[1] != secondActor || savedName == nil || *savedName != name {
		t.Fatalf("expected one audited update and no stale write, got %+v", store)
	}
}

func TestIdentificationRequiresCompleteFieldsAndRejectsDuplicateDocument(t *testing.T) {
	store := newMemoryStore()
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	first := provisionalCreation()
	second := first
	second.ResourceID = "88888888-8888-4888-8888-888888888888"
	second.Payload.ID = second.ResourceID
	second.OperationID = "99999999-9999-4999-8999-999999999999"
	expectStatus(t, postOperation(t, router, "first", first), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", second), http.StatusOK)

	payload := map[string]any{"id": first.ResourceID, "identificationStatus": "identified", "fullName": "Pessoa Sintética", "birthDate": "2000-02-29"}
	command := map[string]any{
		"operationId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "resourceId": first.ResourceID,
		"resourceType": "person", "action": "update-identification", "baseVersion": 1, "createdAt": first.CreatedAt, "payload": payload,
	}
	expectStatus(t, postOperation(t, router, "first", command), http.StatusBadRequest)
	payload["documentKind"], payload["documentNumber"] = "cpf", "123.456.789-00"
	expectStatus(t, postOperation(t, router, "first", command), http.StatusOK)
	command["resourceId"], payload["id"], command["operationId"] = second.ResourceID, second.ResourceID, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	payload["documentNumber"] = "12345678900"
	duplicate := postOperation(t, router, "first", command)
	expectStatus(t, duplicate, http.StatusConflict)
	if !strings.Contains(duplicate.Body.String(), `"document_exists"`) || store.people[second.ResourceID].IdentificationStatus != "pending" {
		t.Fatalf("expected unchanged provisional person and duplicate document conflict, got %s", duplicate.Body)
	}
}

func TestConfirmedEncounterListRequiresAuthorization(t *testing.T) {
	router := NewRouter(newMemoryStore(), verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	request := httptest.NewRequest(http.MethodGet, "/atendimentos", nil)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	expectStatus(t, response, http.StatusUnauthorized)

	request = httptest.NewRequest(http.MethodGet, "/atendimentos", nil)
	request.Header.Set("Authorization", "Bearer first")
	response = httptest.NewRecorder()
	router.ServeHTTP(response, request)
	expectStatus(t, response, http.StatusOK)
	if strings.TrimSpace(response.Body.String()) != `[]` {
		t.Fatalf("empty authorized encounter list = %s, want []", response.Body.String())
	}
}

func TestConfirmedEncounterDetailsIncludeClinicalEntries(t *testing.T) {
	store := newMemoryStore()
	store.medications["11111111-1111-4111-8111-111111111141"] = Medication{ID: "11111111-1111-4111-8111-111111111141", Name: "Medicamento sintético", Active: true}
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	person := provisionalCreation()
	name := "Pessoa Sintética"
	person.Payload.FullName = &name
	expectStatus(t, postOperation(t, router, "first", person), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", clinicalCommand("11111111-1111-4111-8111-111111111121", "medical-record", testRecordID,
		map[string]any{"personId": personID})), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", clinicalCommand("11111111-1111-4111-8111-111111111122", "encounter", testEncounterID,
		map[string]any{"medicalRecordId": testRecordID, "occurredAt": "2026-12-05T12:00:00Z", "notes": "Atendimento sintético"})), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", clinicalCommand("11111111-1111-4111-8111-111111111124", "assessment", "11111111-1111-4111-8111-111111111134",
		map[string]any{"encounterId": testEncounterID, "observedAt": "2026-12-05T12:01:00Z", "heartRate": 78, "glasgowEye": 4})), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", clinicalCommand("11111111-1111-4111-8111-111111111126", "triage-assessment", "11111111-1111-4111-8111-111111111136",
		map[string]any{"encounterId": testEncounterID, "assessedAt": "2026-12-05T12:02:00Z", "protocolCode": "START", "classificationCode": "Verde"})), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", clinicalCommand("11111111-1111-4111-8111-111111111127", "medication-administration", "11111111-1111-4111-8111-111111111137",
		map[string]any{"encounterId": testEncounterID, "medicationId": "11111111-1111-4111-8111-111111111141", "medicationLabel": "Medicamento sintético", "quantity": 1, "unit": "dose", "route": "oral", "administeredAt": "2026-12-05T12:03:00Z"})), http.StatusOK)

	request := httptest.NewRequest(http.MethodGet, "/atendimentos/"+testEncounterID, nil)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	expectStatus(t, response, http.StatusUnauthorized)

	request = httptest.NewRequest(http.MethodGet, "/atendimentos/"+testEncounterID, nil)
	request.Header.Set("Authorization", "Bearer first")
	response = httptest.NewRecorder()
	router.ServeHTTP(response, request)
	expectStatus(t, response, http.StatusOK)
	for _, field := range []string{`"fullName":"Pessoa Sintética"`, `"notes":"Atendimento sintético"`, `"heartRate":78`, `"glasgowEye":4`, `"protocolCode":"START"`, `"classificationCode":"Verde"`, `"medicationLabel":"Medicamento sintético"`} {
		if !strings.Contains(response.Body.String(), field) {
			t.Errorf("encounter response is missing %s: %s", field, response.Body.String())
		}
	}
}
