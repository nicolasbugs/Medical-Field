import pytest

from app.config import Settings
from app.main import create_app


def make_settings(*, smtp_host="localhost", smtp_port=1025):
    return Settings(
        jwt_secret="x" * 40,
        jwt_issuer="issuer",
        jwt_audience="documents",
        clinical_api_url="http://localhost:8081",
        database_url="postgresql://localhost/documents",
        smtp_host=smtp_host,
        smtp_port=smtp_port,
        sender="medical-field@localhost",
        portal_origin="",
    )


def test_app_factory_rejects_external_smtp_even_with_explicit_settings():
    with pytest.raises(ValueError, match="local test capture"):
        create_app(settings=make_settings(smtp_host="mail.external.example"), clinical_client=object(),
            delivery_repository=object(), mail_sender=object())


def test_app_factory_rejects_local_smtp_ports_that_can_forward_to_a_relay():
    for port in (25, 587):
        with pytest.raises(ValueError, match="port 1025"):
            create_app(settings=make_settings(smtp_port=port), clinical_client=object(),
                delivery_repository=object(), mail_sender=object())


def test_app_factory_accepts_mailpit_smtp_port():
    app = create_app(settings=make_settings(smtp_host="mailpit", smtp_port=1025), clinical_client=object(),
        delivery_repository=object(), mail_sender=object())

    assert app.title == "Medical-Field · Documentos"
