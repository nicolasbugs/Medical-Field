package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"medical-field/clinical/internal/clinical"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(logger); err != nil {
		logger.Error("clinical_startup_failed", "reason", err.Error())
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	verify, err := clinical.NewJWTVerifier([]byte(os.Getenv("CLINICAL_JWT_SECRET")),
		os.Getenv("CLINICAL_JWT_ISSUER"), os.Getenv("CLINICAL_JWT_AUDIENCE"))
	if err != nil {
		return err
	}
	databaseURL := strings.TrimSpace(os.Getenv("CLINICAL_DATABASE_URL"))
	if databaseURL == "" {
		return errors.New("CLINICAL_DATABASE_URL is required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return errors.New("invalid clinical database configuration")
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		return errors.New("clinical database unavailable")
	}
	cancel()

	address := strings.TrimSpace(os.Getenv("CLINICAL_ADDR"))
	if address == "" {
		address = ":8081"
	}
	gin.SetMode(gin.ReleaseMode)
	server := &http.Server{
		Addr: address,
		Handler: clinical.NewRouter(clinical.PostgresStore{Pool: pool}, verify, logger,
			strings.TrimSpace(os.Getenv("CLINICAL_FIELD_ORIGIN"))),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       time.Minute,
	}
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return errors.New("could not serve clinical API")
	}
	return nil
}
