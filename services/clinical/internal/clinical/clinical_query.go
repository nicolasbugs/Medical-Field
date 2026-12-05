package clinical

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

type EncounterSummary struct {
	ID                   string    `json:"id"`
	MedicalRecordID      string    `json:"medicalRecordId"`
	PersonID             string    `json:"personId"`
	PersonName           *string   `json:"personName,omitempty"`
	IdentificationStatus string    `json:"identificationStatus"`
	OccurredAt           time.Time `json:"occurredAt"`
}

type EncounterLister interface {
	ListConfirmedEncounters(context.Context, Actor) ([]EncounterSummary, error)
}

var ErrEncounterNotFound = errors.New("encounter not found")

type EncounterPerson struct {
	ID                   string  `json:"id"`
	IdentificationStatus string  `json:"identificationStatus"`
	FullName             *string `json:"fullName,omitempty"`
	BirthDate            *string `json:"birthDate,omitempty"`
	DocumentKind         *string `json:"documentKind,omitempty"`
	DocumentNumber       *string `json:"documentNumber,omitempty"`
}

type EncounterAssessment struct {
	ID               string    `json:"id"`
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

type EncounterTriage struct {
	ID                 string    `json:"id"`
	ProtocolCode       string    `json:"protocolCode"`
	ClassificationCode string    `json:"classificationCode"`
	AssessedAt         time.Time `json:"assessedAt"`
}

type EncounterMedication struct {
	ID              string    `json:"id"`
	MedicationID    string    `json:"medicationId"`
	MedicationLabel string    `json:"medicationLabel"`
	Quantity        float64   `json:"quantity"`
	Unit            string    `json:"unit"`
	Route           string    `json:"route"`
	AdministeredAt  time.Time `json:"administeredAt"`
}

type EncounterDetails struct {
	ID                        string                `json:"id"`
	MedicalRecordID           string                `json:"medicalRecordId"`
	ProfessionalID            string                `json:"professionalId"`
	OccurredAt                time.Time             `json:"occurredAt"`
	Status                    string                `json:"status"`
	Notes                     *string               `json:"notes,omitempty"`
	Version                   int                   `json:"version"`
	Person                    EncounterPerson       `json:"person"`
	Assessments               []EncounterAssessment `json:"assessments"`
	TriageAssessments         []EncounterTriage     `json:"triageAssessments"`
	MedicationAdministrations []EncounterMedication `json:"medicationAdministrations"`
}

type EncounterReader interface {
	EncounterLister
	ReadConfirmedEncounter(context.Context, string) (EncounterDetails, error)
}

func registerEncounterRoutes(router *gin.RouterGroup, store Store) {
	router.GET("", func(c *gin.Context) {
		lister, ok := store.(EncounterLister)
		if !ok {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "internal_error"})
			return
		}
		actor := c.MustGet("actor").(Actor)
		encounters, err := lister.ListConfirmedEncounters(c.Request.Context(), actor)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "internal_error"})
			return
		}
		c.Header("Cache-Control", "no-store")
		c.JSON(http.StatusOK, encounters)
	})
	router.GET("/:id", func(c *gin.Context) {
		reader, ok := store.(EncounterReader)
		if !ok {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "internal_error"})
			return
		}
		id := c.Param("id")
		if !isID(id) {
			c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"code": "invalid_id"})
			return
		}
		encounter, err := reader.ReadConfirmedEncounter(c.Request.Context(), id)
		if errors.Is(err, ErrEncounterNotFound) {
			c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"code": "not_found"})
			return
		}
		if err != nil {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "internal_error"})
			return
		}
		c.Header("Cache-Control", "no-store")
		c.JSON(http.StatusOK, encounter)
	})
}
