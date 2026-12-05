package clinical

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAssessmentMeasurementBounds(t *testing.T) {
	components := []struct {
		name    string
		maximum int32
		update  func(*assessmentInput, *int32)
	}{
		{"eye", 4, func(input *assessmentInput, value *int32) { input.GlasgowEye = value }},
		{"verbal", 5, func(input *assessmentInput, value *int32) { input.GlasgowVerbal = value }},
		{"motor", 6, func(input *assessmentInput, value *int32) { input.GlasgowMotor = value }},
	}
	observation := assessmentInput{EncounterID: testEncounterID, ObservedAt: time.Date(2026, 12, 4, 15, 3, 0, 0, time.UTC)}
	for _, component := range components {
		t.Run(component.name, func(t *testing.T) {
			for _, test := range []struct {
				value int32
				valid bool
			}{
				{0, false}, {1, true}, {component.maximum, true}, {component.maximum + 1, false},
			} {
				input := observation
				component.update(&input, &test.value)
				if actual := input.valid(); actual != test.valid {
					t.Errorf("score %d valid = %v, want %v", test.value, actual, test.valid)
				}
			}
		})
	}
	for _, test := range []struct {
		value float64
		valid bool
	}{
		{-0.1, false}, {0, true}, {37.25, true}, {100, true}, {100.1, false},
	} {
		input := observation
		input.Temperature = &test.value
		if actual := input.valid(); actual != test.valid {
			t.Errorf("temperature %v valid = %v, want %v", test.value, actual, test.valid)
		}
	}
}

func TestFieldCatalogPreflight(t *testing.T) {
	router := NewRouter(newMemoryStore(), verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "http://localhost:4173")
	request := httptest.NewRequest(http.MethodOptions, "/medicamentos", nil)
	request.Header.Set("Origin", "http://localhost:4173")
	request.Header.Set("Access-Control-Request-Method", http.MethodGet)
	request.Header.Set("Access-Control-Request-Headers", "authorization")
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	expectStatus(t, response, http.StatusNoContent)
	if response.Header().Get("Access-Control-Allow-Methods") != http.MethodGet {
		t.Fatal("expected GET access for the authenticated field catalog")
	}
}

func (m *memoryTx) InsertClinicalEntry(_ context.Context, _ Actor, operation Operation, entry clinicalEntry) error {
	if _, exists := m.clinicalEntries[operation.ResourceID]; exists {
		return ErrClinicalEntryExists
	}
	var dependency bool
	switch input := entry.(type) {
	case *recordInput:
		_, dependency = m.people[input.PersonID]
		for _, candidate := range m.clinicalEntries {
			if record, ok := candidate.(*recordInput); ok && record.PersonID == input.PersonID {
				return ErrClinicalEntryExists
			}
		}
	case *encounterInput:
		_, dependency = m.clinicalEntries[input.MedicalRecordID].(*recordInput)
	case *assessmentInput:
		_, dependency = m.clinicalEntries[input.EncounterID].(*encounterInput)
	case *triageInput:
		_, dependency = m.clinicalEntries[input.EncounterID].(*encounterInput)
	case *administrationInput:
		_, medicationExists := m.medications[input.MedicationID]
		_, encounterExists := m.clinicalEntries[input.EncounterID].(*encounterInput)
		dependency = medicationExists && encounterExists
	}
	if !dependency {
		return ErrClinicalDependency
	}
	m.clinicalEntries[operation.ResourceID] = entry
	return nil
}

func (m *memoryTx) ListConfirmedEncounters(_ context.Context, _ Actor) ([]EncounterSummary, error) {
	encounters := make([]EncounterSummary, 0)
	for _, value := range m.clinicalEntries {
		encounter, ok := value.(*encounterInput)
		if !ok {
			continue
		}
		record, ok := m.clinicalEntries[encounter.MedicalRecordID].(*recordInput)
		if !ok {
			continue
		}
		person, ok := m.people[record.PersonID]
		if !ok {
			continue
		}
		encounters = append(encounters, EncounterSummary{ID: encounter.ID, MedicalRecordID: record.ID,
			PersonID: person.ID, PersonName: person.FullName, IdentificationStatus: person.IdentificationStatus,
			OccurredAt: encounter.OccurredAt})
	}
	return encounters, nil
}

func (m *memoryTx) ReadConfirmedEncounter(_ context.Context, id string) (EncounterDetails, error) {
	input, exists := m.clinicalEntries[id].(*encounterInput)
	if !exists {
		return EncounterDetails{}, ErrEncounterNotFound
	}
	record, exists := m.clinicalEntries[input.MedicalRecordID].(*recordInput)
	if !exists {
		return EncounterDetails{}, ErrEncounterNotFound
	}
	person, exists := m.people[record.PersonID]
	if !exists {
		return EncounterDetails{}, ErrEncounterNotFound
	}
	details := EncounterDetails{ID: input.ID, MedicalRecordID: input.MedicalRecordID,
		ProfessionalID: firstActor.ProfessionalID, OccurredAt: input.OccurredAt, Status: "open",
		Notes: input.Notes, Version: 1, Person: EncounterPerson{ID: person.ID,
			IdentificationStatus: person.IdentificationStatus, FullName: person.FullName}}
	for _, entry := range m.clinicalEntries {
		switch value := entry.(type) {
		case *assessmentInput:
			if value.EncounterID == id {
				details.Assessments = append(details.Assessments, EncounterAssessment{ID: value.ID,
					ObservedAt: value.ObservedAt, Systolic: value.Systolic, Diastolic: value.Diastolic,
					HeartRate: value.HeartRate, RespiratoryRate: value.RespiratoryRate,
					OxygenSaturation: value.OxygenSaturation, Temperature: value.Temperature,
					GlasgowEye: value.GlasgowEye, GlasgowVerbal: value.GlasgowVerbal, GlasgowMotor: value.GlasgowMotor})
			}
		case *triageInput:
			if value.EncounterID == id {
				details.TriageAssessments = append(details.TriageAssessments, EncounterTriage{ID: value.ID,
					ProtocolCode: value.ProtocolCode, ClassificationCode: value.ClassificationCode, AssessedAt: value.AssessedAt})
			}
		case *administrationInput:
			if value.EncounterID == id {
				details.MedicationAdministrations = append(details.MedicationAdministrations, EncounterMedication{ID: value.ID,
					MedicationID: value.MedicationID, MedicationLabel: value.MedicationLabel, Quantity: value.Quantity,
					Unit: value.Unit, Route: value.Route, AdministeredAt: value.AdministeredAt})
			}
		}
	}
	return details, nil
}

const testRecordID = "11111111-1111-4111-8111-111111111112"
const testEncounterID = "11111111-1111-4111-8111-111111111113"

func clinicalCommand(operationID, resource, id string, fields map[string]any) map[string]any {
	fields["id"] = id
	return map[string]any{
		"operationId": operationID, "resourceType": resource, "resourceId": id,
		"action": "create", "payload": fields, "baseVersion": nil, "createdAt": "2026-12-04T15:04:00Z",
	}
}

func TestClinicalRecordAndEncounterCreation(t *testing.T) {
	store := newMemoryStore()
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	record := clinicalCommand("11111111-1111-4111-8111-111111111121", "medical-record", testRecordID, map[string]any{"personId": personID})
	encounter := clinicalCommand("11111111-1111-4111-8111-111111111122", "encounter", testEncounterID,
		map[string]any{"medicalRecordId": testRecordID, "occurredAt": "2026-12-04T15:03:00Z", "notes": "Ocorrência sintética"})
	expectStatus(t, postOperation(t, router, "first", provisionalCreation()), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", encounter), http.StatusConflict)
	expectStatus(t, postOperation(t, router, "first", record), http.StatusOK)
	first := postOperation(t, router, "second", encounter)
	expectStatus(t, first, http.StatusOK)
	replay := postOperation(t, router, "second", encounter)
	expectStatus(t, replay, http.StatusOK)
	if first.Body.String() != replay.Body.String() || !strings.Contains(replay.Body.String(), `"version":1`) {
		t.Fatalf("inconsistent encounter receipt: %s and %s", first.Body, replay.Body)
	}
	if len(store.receipts) != 3 || len(store.audit) != 3 || store.audit[2] != secondActor {
		t.Fatalf("expected one receipt and one signed-author audit per creation")
	}
}

func TestClinicalCaptureAcceptsRepeatedAssessmentsAndDeclaredTriage(t *testing.T) {
	store := newMemoryStore()
	router := NewRouter(store, verifyTestToken, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	expectStatus(t, postOperation(t, router, "first", provisionalCreation()), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", clinicalCommand("11111111-1111-4111-8111-111111111121", "medical-record", testRecordID, map[string]any{"personId": personID})), http.StatusOK)
	expectStatus(t, postOperation(t, router, "first", clinicalCommand("11111111-1111-4111-8111-111111111122", "encounter", testEncounterID,
		map[string]any{"medicalRecordId": testRecordID, "occurredAt": "2026-12-04T15:03:00Z"})), http.StatusOK)
	for _, ids := range [][2]string{
		{"11111111-1111-4111-8111-111111111124", "11111111-1111-4111-8111-111111111134"},
		{"11111111-1111-4111-8111-111111111125", "11111111-1111-4111-8111-111111111135"},
	} {
		event := clinicalCommand(ids[0], "assessment", ids[1], map[string]any{
			"encounterId": testEncounterID, "observedAt": "2026-12-04T15:03:12Z", "heartRate": 78,
			"glasgowEye": 4, "glasgowVerbal": 5, "glasgowMotor": 6,
		})
		expectStatus(t, postOperation(t, router, "first", event), http.StatusOK)
	}
	triage := clinicalCommand("11111111-1111-4111-8111-111111111126", "triage-assessment", "11111111-1111-4111-8111-111111111136", map[string]any{
		"encounterId": testEncounterID, "assessedAt": "2026-12-04T15:03:15Z", "protocolCode": "START", "classificationCode": "Classificação declarada sintética",
	})
	expectStatus(t, postOperation(t, router, "second", triage), http.StatusOK)
	medicationID := "11111111-1111-4111-8111-111111111141"
	store.medications[medicationID] = Medication{ID: medicationID, Name: "Catálogo renomeado", Active: false}
	administration := clinicalCommand("11111111-1111-4111-8111-111111111127", "medication-administration", "11111111-1111-4111-8111-111111111137", map[string]any{
		"encounterId": testEncounterID, "medicationId": medicationID, "medicationLabel": "Rótulo sintético antigo",
		"quantity": 0.25, "unit": "unidade de demonstração", "route": "via declarada", "administeredAt": "2026-12-04T15:03:22Z",
	})
	expectStatus(t, postOperation(t, router, "second", administration), http.StatusOK)
	if len(store.receipts) != 7 || len(store.audit) != 7 || store.audit[6] != secondActor {
		t.Fatalf("expected seven stable receipts and audit events")
	}
}
