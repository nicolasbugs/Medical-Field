package clinical

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/golang-jwt/jwt/v5"
)

type clinicalClaims struct {
	jwt.RegisteredClaims
	DeviceID string `json:"device_id"`
	Scope    string `json:"scope"`
}

func NewJWTVerifier(secret []byte, issuer string, audience string) (VerifyToken, error) {
	issuer = strings.TrimSpace(issuer)
	audience = strings.TrimSpace(audience)
	if len(secret) < 32 || issuer == "" || audience == "" {
		return nil, errors.New("clinical JWT requires a secret with at least 32 bytes, issuer and audience")
	}

	key := bytes.Clone(secret)
	parser := jwt.NewParser(
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithIssuer(issuer),
		jwt.WithAudience(audience),
		jwt.WithExpirationRequired(),
	)
	return func(_ context.Context, raw string) (Actor, error) {
		var claims clinicalClaims
		token, err := parser.ParseWithClaims(raw, &claims, func(_ *jwt.Token) (any, error) { return key, nil })
		if err != nil || !token.Valid || !isID(claims.Subject) || !isID(claims.DeviceID) {
			return Actor{}, ErrUnauthorized
		}
		scopes := strings.Fields(claims.Scope)
		if !slices.Contains(scopes, "clinical:sync") {
			return Actor{}, ErrForbidden
		}
		return Actor{ProfessionalID: claims.Subject, DeviceID: claims.DeviceID,
			CanWriteMedications: slices.Contains(scopes, "clinical:medications:write")}, nil
	}, nil
}
