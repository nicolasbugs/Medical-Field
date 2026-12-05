package clinical

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestJWTVerifierChecksSignatureClaimsAndScope(t *testing.T) {
	key := []byte("test-only-secret-for-signing-synthetic-tokens")
	verify, err := NewJWTVerifier(key, "medical-field-test", "clinical-test")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	tests := []struct {
		name   string
		signer jwt.SigningMethod
		change func(jwt.MapClaims)
		key    []byte
		want   error
	}{
		{name: "authorized"},
		{name: "wrong issuer", change: func(c jwt.MapClaims) { c["iss"] = "other" }, want: ErrUnauthorized},
		{name: "wrong audience", change: func(c jwt.MapClaims) { c["aud"] = "other" }, want: ErrUnauthorized},
		{name: "no expiration", change: func(c jwt.MapClaims) { delete(c, "exp") }, want: ErrUnauthorized},
		{name: "expired", change: func(c jwt.MapClaims) { c["exp"] = now.Add(-time.Minute).Unix() }, want: ErrUnauthorized},
		{name: "wrong algorithm", signer: jwt.SigningMethodHS384, want: ErrUnauthorized},
		{name: "wrong key", key: []byte("wrong test signing secret"), want: ErrUnauthorized},
		{name: "bad actor", change: func(c jwt.MapClaims) { c["sub"] = "invalid" }, want: ErrUnauthorized},
		{name: "bad device", change: func(c jwt.MapClaims) { c["device_id"] = "invalid" }, want: ErrUnauthorized},
		{name: "no scope", change: func(c jwt.MapClaims) { c["scope"] = "profile:basic" }, want: ErrForbidden},
	}
	for _, entry := range tests {
		t.Run(entry.name, func(t *testing.T) {
			claims := jwt.MapClaims{
				"sub": firstActor.ProfessionalID, "device_id": firstActor.DeviceID, "scope": "clinical:sync",
				"iss": "medical-field-test", "aud": "clinical-test", "exp": now.Add(time.Minute).Unix(),
			}
			if entry.change != nil {
				entry.change(claims)
			}
			signer := entry.signer
			if signer == nil {
				signer = jwt.SigningMethodHS256
			}
			testKey := entry.key
			if testKey == nil {
				testKey = key
			}
			token, err := jwt.NewWithClaims(signer, claims).SignedString(testKey)
			if err != nil {
				t.Fatal(err)
			}
			actor, err := verify(context.Background(), token)
			if !errors.Is(err, entry.want) {
				t.Fatalf("expected %v, got %v", entry.want, err)
			}
			if entry.want == nil && actor != firstActor {
				t.Fatalf("expected verified actor %v, got %v", firstActor, actor)
			}
		})
	}
}

func TestJWTVerifierAcceptsClinicalReadScope(t *testing.T) {
	verify, err := NewJWTVerifier([]byte("test-only-secret-for-signing-synthetic-tokens"), "medical-field-test", "clinical-test")
	if err != nil {
		t.Fatal(err)
	}
	claims := jwt.MapClaims{
		"sub": firstActor.ProfessionalID, "scope": "clinical:read",
		"iss": "medical-field-test", "aud": "clinical-test", "exp": time.Now().Add(time.Minute).Unix(),
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte("test-only-secret-for-signing-synthetic-tokens"))
	if err != nil {
		t.Fatal(err)
	}
	actor, err := verify(context.Background(), token)
	if err != nil {
		t.Fatalf("clinical:read token was rejected: %v", err)
	}
	if !actor.CanReadClinical || actor.CanSyncClinical {
		t.Fatalf("read-only token capabilities = %+v, want read without sync", actor)
	}
	router := NewRouter(newMemoryStore(), verify, slog.New(slog.NewJSONHandler(io.Discard, nil)), "")
	request := httptest.NewRequest(http.MethodGet, "/atendimentos", nil)
	request.Header.Set("Authorization", "Bearer "+token)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	expectStatus(t, response, http.StatusOK)

	request = httptest.NewRequest(http.MethodPost, syncPath, nil)
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	response = httptest.NewRecorder()
	router.ServeHTTP(response, request)
	expectStatus(t, response, http.StatusForbidden)
}
