from dataclasses import dataclass
import os


LOCAL_SMTP_HOSTS = {"localhost", "127.0.0.1", "::1", "mailpit"}


@dataclass(frozen=True)
class Settings:
    jwt_secret: str
    jwt_issuer: str
    jwt_audience: str
    clinical_api_url: str
    database_url: str
    smtp_host: str
    smtp_port: int
    sender: str
    portal_origin: str

    @classmethod
    def from_environment(cls):
        smtp_host = os.getenv("DOCUMENTS_SMTP_HOST", "mailpit").strip().lower()
        if smtp_host not in LOCAL_SMTP_HOSTS:
            raise ValueError("documents SMTP must point to the local test capture service")
        return cls(
            jwt_secret=os.getenv("DOCUMENTS_JWT_SECRET", ""),
            jwt_issuer=os.getenv("DOCUMENTS_JWT_ISSUER", ""),
            jwt_audience=os.getenv("DOCUMENTS_JWT_AUDIENCE", ""),
            clinical_api_url=os.getenv("CLINICAL_API_URL", "http://localhost:8081").rstrip("/"),
            database_url=os.getenv("DOCUMENTS_DATABASE_URL", ""),
            smtp_host=smtp_host,
            smtp_port=int(os.getenv("DOCUMENTS_SMTP_PORT", "1025")),
            sender=os.getenv("DOCUMENTS_EMAIL_FROM", "medical-field@localhost"),
            portal_origin=os.getenv("DOCUMENTS_PORTAL_ORIGIN", ""),
        )

    def validate_auth(self):
        if len(self.jwt_secret.encode("utf-8")) < 32 or not self.jwt_issuer or not self.jwt_audience:
            raise ValueError("documents JWT requires a secret with at least 32 bytes, issuer and audience")

    def validate_smtp(self):
        if self.smtp_host.strip().lower() not in LOCAL_SMTP_HOSTS:
            raise ValueError("documents SMTP must point to the local test capture service")
        if self.smtp_port != 1025:
            raise ValueError("documents SMTP capture must use port 1025")
