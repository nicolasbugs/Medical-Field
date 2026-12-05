package clinical

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

const medicationsPath = "/medicamentos"

func registerMedicationRoutes(routes *gin.RouterGroup, store Store) {
	routes.GET("", func(c *gin.Context) {
		medications, err := store.ListActiveMedications(c.Request.Context())
		if err != nil {
			writeAPIError(c, err)
			return
		}
		c.JSON(http.StatusOK, medications)
	})
	routes.GET("/:id", func(c *gin.Context) {
		id, valid := medicationID(c)
		if !valid {
			return
		}
		medication, err := store.ReadMedication(c.Request.Context(), id)
		if err != nil {
			writeAPIError(c, err)
			return
		}
		c.JSON(http.StatusOK, medication)
	})
	writes := routes.Group("", requireMedicationWrite)
	writes.POST("", writeMedication(store, http.StatusCreated))
	writes.PUT("/:id", writeMedication(store, http.StatusOK))
	writes.DELETE("/:id", func(c *gin.Context) {
		id, valid := medicationID(c)
		if !valid {
			return
		}
		actor := c.MustGet("actor").(Actor)
		if err := archiveMedication(c.Request.Context(), store, actor, id); err != nil {
			writeAPIError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	})
}

func requireMedicationWrite(c *gin.Context) {
	actor := c.MustGet("actor").(Actor)
	if !actor.CanWriteMedications {
		writeAPIError(c, ErrForbidden)
		return
	}
	c.Next()
}

func medicationID(c *gin.Context) (string, bool) {
	id := c.Param("id")
	if !isID(id) {
		writeAPIError(c, ErrInvalidMedication)
		return "", false
	}
	return id, true
}

func writeMedication(store Store, success int) gin.HandlerFunc {
	return func(c *gin.Context) {
		var id string
		if success == http.StatusOK {
			var valid bool
			id, valid = medicationID(c)
			if !valid {
				return
			}
		}
		var input medicationInput
		if !decodeJSON(c, &input) {
			writeAPIError(c, ErrInvalidMedication)
			return
		}
		actor := c.MustGet("actor").(Actor)
		medication, err := saveMedication(c.Request.Context(), store, actor, id, input)
		if err != nil {
			writeAPIError(c, err)
			return
		}
		if success == http.StatusCreated {
			c.Header("Location", medicationsPath+"/"+medication.ID)
		}
		c.JSON(success, medication)
	}
}
