package clinical

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type VerifyToken func(context.Context, string) (Actor, error)

const syncPath = "/sync/operations"

func NewRouter(store Store, verify VerifyToken, logger *slog.Logger, fieldOrigin string) http.Handler {
	router := gin.New()
	_ = router.SetTrustedProxies(nil)
	router.Use(accessLog(logger), gin.CustomRecoveryWithWriter(io.Discard, func(c *gin.Context, _ any) {
		c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "internal_error"})
	}))
	if fieldOrigin != "" {
		router.Use(fieldCORS(fieldOrigin))
	}
	router.POST(syncPath, requireActor(verify), func(c *gin.Context) {
		var operation Operation
		if !decodeJSON(c, &operation) {
			writeAPIError(c, ErrInvalidOperation)
			return
		}
		actor := c.MustGet("actor").(Actor)
		receipt, err := applyOperation(c.Request.Context(), store, actor, operation)
		if err != nil {
			writeAPIError(c, err)
			return
		}
		c.Header("Cache-Control", "no-store")
		c.JSON(http.StatusOK, receipt)
	})
	registerMedicationRoutes(router.Group(medicationsPath, requireActor(verify)), store)
	return router
}

func decodeJSON(c *gin.Context, value any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10))
	decoder.DisallowUnknownFields()
	return c.ContentType() == "application/json" && decoder.Decode(value) == nil && decoder.Decode(new(any)) == io.EOF
}

func requireActor(verify VerifyToken) gin.HandlerFunc {
	return func(c *gin.Context) {
		credential := strings.Fields(c.GetHeader("Authorization"))
		if len(credential) != 2 || !strings.EqualFold(credential[0], "Bearer") {
			writeAPIError(c, ErrUnauthorized)
			return
		}
		actor, err := verify(c.Request.Context(), credential[1])
		if err != nil {
			writeAPIError(c, err)
			return
		}
		c.Set("actor", actor)
		c.Header("Cache-Control", "no-store")
		c.Next()
	}
}

func writeAPIError(c *gin.Context, err error) {
	status, code := http.StatusInternalServerError, "internal_error"
	switch {
	case errors.Is(err, ErrInvalidOperation):
		status, code = http.StatusBadRequest, "invalid_operation"
	case errors.Is(err, ErrUnauthorized):
		status, code = http.StatusUnauthorized, "unauthorized"
		c.Header("WWW-Authenticate", "Bearer")
	case errors.Is(err, ErrForbidden):
		status, code = http.StatusForbidden, "forbidden"
	case errors.Is(err, ErrOperationReused):
		status, code = http.StatusConflict, "operation_reused"
	case errors.Is(err, ErrPersonExists):
		status, code = http.StatusConflict, "person_exists"
	case errors.Is(err, ErrVersionConflict):
		status, code = http.StatusConflict, "version_conflict"
	case errors.Is(err, ErrDocumentExists):
		status, code = http.StatusConflict, "document_exists"
	case errors.Is(err, ErrInvalidMedication):
		status, code = http.StatusBadRequest, "invalid_medication"
	case errors.Is(err, ErrMedicationNotFound):
		status, code = http.StatusNotFound, "medication_not_found"
	case errors.Is(err, ErrMedicationArchived):
		status, code = http.StatusConflict, "medication_archived"
	case errors.Is(err, ErrMedicationCodeUsed):
		status, code = http.StatusConflict, "medication_code_exists"
	}
	c.Header("Cache-Control", "no-store")
	c.AbortWithStatusJSON(status, gin.H{"code": code})
}

func accessLog(logger *slog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		started := time.Now()
		c.Next()
		var professionalID any
		if actor, ok := c.Get("actor"); ok {
			professionalID = actor.(Actor).ProfessionalID
		}
		route := c.FullPath()
		if route == "" && c.Request.Method == http.MethodOptions && c.Request.URL.Path == syncPath {
			route = syncPath
		}
		logger.Info("http_request", "client_ip", c.ClientIP(), "professional_id", professionalID,
			"method", c.Request.Method, "route", route, "status", c.Writer.Status(),
			"duration_ms", time.Since(started).Milliseconds())
	}
}

func fieldCORS(origin string) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Writer.Header().Add("Vary", "Origin")
		if c.GetHeader("Origin") == origin {
			c.Header("Access-Control-Allow-Origin", origin)
			if c.Request.Method == http.MethodOptions && c.Request.URL.Path == syncPath &&
				c.GetHeader("Access-Control-Request-Method") == http.MethodPost {
				c.Header("Access-Control-Allow-Methods", http.MethodPost)
				c.Header("Access-Control-Allow-Headers", "Authorization, Content-Type")
				c.AbortWithStatus(http.StatusNoContent)
				return
			}
		}
		c.Next()
	}
}
