package clinical

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type medicationResponse struct {
	ID           string
	Code         string
	Name         string
	Presentation *string
	Active       bool
	UpdatedAt    time.Time
}

func (m *memoryTx) ListActiveMedications(_ context.Context) ([]Medication, error) {
	items := make([]Medication, 0)
	for _, item := range m.medications {
		if item.Active {
			items = append(items, item)
		}
	}
	slices.SortFunc(items, func(a, b Medication) int { return strings.Compare(a.Code, b.Code) })
	return items, nil
}

func (m *memoryTx) ReadMedication(_ context.Context, id string) (Medication, error) {
	item, exists := m.medications[id]
	if !exists {
		return Medication{}, ErrMedicationNotFound
	}
	return item, nil
}

func (m *memoryTx) InsertMedication(_ context.Context, medication Medication) error {
	for id, item := range m.medications {
		if id != medication.ID && item.Code == medication.Code {
			return ErrMedicationCodeUsed
		}
	}
	m.medications[medication.ID] = medication
	return nil
}

func (m *memoryTx) UpdateMedication(ctx context.Context, medication Medication) error {
	item, err := m.ReadMedication(ctx, medication.ID)
	if err != nil {
		return err
	}
	if !item.Active {
		return ErrMedicationArchived
	}
	return m.InsertMedication(ctx, medication)
}

func (m *memoryTx) ArchiveMedication(ctx context.Context, id string, when time.Time) error {
	item, err := m.ReadMedication(ctx, id)
	if err != nil {
		return err
	}
	if !item.Active {
		return ErrMedicationArchived
	}
	item.Active, item.UpdatedAt = false, when
	m.medications[id] = item
	return nil
}

func catalogRequest(router http.Handler, token, method, path, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}

func decodeMedication(t *testing.T, response *httptest.ResponseRecorder) medicationResponse {
	t.Helper()
	var medication medicationResponse
	if err := json.Unmarshal(response.Body.Bytes(), &medication); err != nil {
		t.Fatal(err)
	}
	return medication
}

func TestMedicationCatalogLifecycle(t *testing.T) {
	store := newMemoryStore()
	var logs bytes.Buffer
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(&logs, nil)), "")
	path := "/medicamentos"
	list := catalogRequest(router, "first", http.MethodGet, path, "")
	expectStatus(t, list, http.StatusOK)
	if list.Body.String() != "[]" {
		t.Fatalf("expected an empty array, got %s", list.Body)
	}
	creation := catalogRequest(router, "catalog-first", http.MethodPost, path,
		`{"code":" cat-001 ","name":" Item Sintético ","presentation":" Demonstração "}`)
	expectStatus(t, creation, http.StatusCreated)
	medication := decodeMedication(t, creation)
	if !isID(medication.ID) || !medication.Active || medication.Code != "CAT-001" || medication.Name != "Item Sintético" ||
		medication.Presentation == nil || *medication.Presentation != "Demonstração" || medication.UpdatedAt.IsZero() || medication.UpdatedAt.Location() != time.UTC {
		t.Fatalf("expected an active, normalized catalog item, got %+v", medication)
	}
	itemPath := path + "/" + medication.ID
	if creation.Header().Get("Location") != itemPath {
		t.Fatalf("Location = %q, want %q", creation.Header().Get("Location"), itemPath)
	}
	list = catalogRequest(router, "first", http.MethodGet, path, "")
	expectStatus(t, list, http.StatusOK)
	var listed []medicationResponse
	if err := json.Unmarshal(list.Body.Bytes(), &listed); err != nil || len(listed) != 1 || listed[0].ID != medication.ID {
		t.Fatalf("expected one item in the active list, got %s", list.Body)
	}
	item := catalogRequest(router, "second", http.MethodGet, itemPath, "")
	expectStatus(t, item, http.StatusOK)
	if decodeMedication(t, item).ID != medication.ID {
		t.Fatal("individual lookup returned another item")
	}
	update := catalogRequest(router, "catalog-second", http.MethodPut, itemPath, `{"code":"CAT-002","name":"Edição Sintética"}`)
	expectStatus(t, update, http.StatusOK)
	edited := decodeMedication(t, update)
	if edited.ID != medication.ID || edited.Name != "Edição Sintética" || edited.Code != "CAT-002" || edited.Presentation != nil {
		t.Fatalf("expected the same item with updated fields, got %+v", edited)
	}
	expectStatus(t, catalogRequest(router, "catalog-second", http.MethodDelete, itemPath, ""), http.StatusNoContent)
	expectStatus(t, catalogRequest(router, "catalog-first", http.MethodDelete, itemPath, ""), http.StatusNoContent)
	item = catalogRequest(router, "first", http.MethodGet, itemPath, "")
	expectStatus(t, item, http.StatusOK)
	if archived := decodeMedication(t, item); archived.Active || archived.Name != edited.Name {
		t.Fatalf("expected archived item to remain available, got %+v", archived)
	}
	list = catalogRequest(router, "first", http.MethodGet, path, "")
	expectStatus(t, list, http.StatusOK)
	if list.Body.String() != "[]" {
		t.Fatalf("archived item remained in the active list: %s", list.Body)
	}
	expectStatus(t, catalogRequest(router, "catalog-first", http.MethodPut, itemPath, `{"code":"CAT-002","name":"Tentativa"}`), http.StatusConflict)
	firstWriter, _ := verifyTestToken(context.Background(), "catalog-first")
	secondWriter, _ := verifyTestToken(context.Background(), "catalog-second")
	if len(store.audit) != 3 || store.audit[0] != firstWriter || store.audit[1] != secondWriter || store.audit[2] != secondWriter {
		t.Fatalf("expected the three mutations to be audited exactly once: %+v", store.audit)
	}
	for index, want := range []string{"create", "update", "archive"} {
		event := store.auditEvents[index]
		if event.Action != want || event.ResourceType != "medication" || event.ResourceID != medication.ID ||
			!isID(event.OperationID) || event.OccurredAt.IsZero() {
			t.Errorf("incorrect audit metadata for %s: %+v", want, event)
		}
	}
	if strings.Contains(logs.String(), "Edição Sintética") || strings.Contains(logs.String(), "Bearer ") {
		t.Fatal("HTTP logs contained payload or credential")
	}
}

func TestMedicationCatalogValidatesAuthorizationAndRollsBackAuditFailure(t *testing.T) {
	store := newMemoryStore()
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	path := "/medicamentos"
	unknownItem := path + "/11111111-1111-4111-8111-111111111111"
	for _, route := range []struct{ method, path string }{
		{http.MethodGet, path}, {http.MethodPost, path}, {http.MethodGet, unknownItem},
		{http.MethodPut, unknownItem}, {http.MethodDelete, unknownItem},
	} {
		expectStatus(t, catalogRequest(router, "", route.method, route.path, ""), http.StatusUnauthorized)
		expectStatus(t, catalogRequest(router, "unscoped", route.method, route.path, ""), http.StatusForbidden)
	}
	expectStatus(t, catalogRequest(router, "first", http.MethodGet, unknownItem, ""), http.StatusNotFound)
	expectStatus(t, catalogRequest(router, "first", http.MethodGet, path+"/invalido", ""), http.StatusBadRequest)
	expectStatus(t, catalogRequest(router, "catalog-first", http.MethodPost, path, `{"code":"   ","name":"Nome Sintético"}`), http.StatusBadRequest)
	expectStatus(t, catalogRequest(router, "catalog-first", http.MethodPost, path, `{"code":"CAT-01","name":"   "}`), http.StatusBadRequest)
	store.auditErr = errors.New("audit unavailable")
	const valid = `{"code":"CAT-01","name":"Nome Sintético"}`
	expectStatus(t, catalogRequest(router, "catalog-first", http.MethodPost, path, valid), http.StatusInternalServerError)
	list := catalogRequest(router, "first", http.MethodGet, path, "")
	expectStatus(t, list, http.StatusOK)
	if list.Body.String() != "[]" {
		t.Fatalf("failed audit left a medication: %s", list.Body)
	}
	store.auditErr = nil
	created := catalogRequest(router, "catalog-first", http.MethodPost, path, valid)
	expectStatus(t, created, http.StatusCreated)
	expectStatus(t, catalogRequest(router, "catalog-second", http.MethodPost, path, `{"code":"cat-01","name":"Outro Item"}`), http.StatusConflict)
	itemPath := path + "/" + decodeMedication(t, created).ID
	store.auditErr = errors.New("audit unavailable")
	expectStatus(t, catalogRequest(router, "catalog-first", http.MethodDelete, itemPath, ""), http.StatusInternalServerError)
	item := catalogRequest(router, "first", http.MethodGet, itemPath, "")
	expectStatus(t, item, http.StatusOK)
	if !decodeMedication(t, item).Active || len(store.audit) != 1 {
		t.Fatal("failed archive audit changed the item or audit history")
	}
}

func TestMedicationCatalogRequiresWriteScopeOnlyForMutations(t *testing.T) {
	const issuer, audience = "synthetic-issuer", "clinical"
	key := []byte("synthetic-signature-fixture-for-clinical-tests")
	verify, err := NewJWTVerifier(key, issuer, audience)
	if err != nil {
		t.Fatal(err)
	}
	token := func(scope string) string {
		t.Helper()
		claims := jwt.MapClaims{
			"iss": issuer, "aud": audience, "sub": firstActor.ProfessionalID, "device_id": firstActor.DeviceID,
			"scope": scope, "exp": time.Now().Add(time.Minute).Unix(),
		}
		signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		return signed
	}
	store := newMemoryStore()
	router := NewRouter(store, verify, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	const path = "/medicamentos"
	readOnly := token("clinical:sync")
	maintenance := token("clinical:sync clinical:medications:write")
	created := catalogRequest(router, maintenance, http.MethodPost, path, `{"code":"CAT-SCOPE","name":"Item sintético"}`)
	expectStatus(t, created, http.StatusCreated)
	itemPath := path + "/" + decodeMedication(t, created).ID
	expectStatus(t, catalogRequest(router, readOnly, http.MethodGet, path, ""), http.StatusOK)
	expectStatus(t, catalogRequest(router, readOnly, http.MethodGet, itemPath, ""), http.StatusOK)
	for _, route := range []struct{ method, path, body string }{
		{http.MethodPost, path, `{"code":"CAT-UNSCOPED","name":"Criação recusada"}`},
		{http.MethodPut, itemPath, `{"code":"CAT-SCOPE","name":"Edição recusada"}`},
		{http.MethodDelete, itemPath, ""},
	} {
		t.Run(route.method, func(t *testing.T) {
			expectStatus(t, catalogRequest(router, readOnly, route.method, route.path, route.body), http.StatusForbidden)
		})
	}
	if len(store.audit) != 1 {
		t.Fatalf("unauthorized request created audit of a mutation: %d events", len(store.audit))
	}
}
