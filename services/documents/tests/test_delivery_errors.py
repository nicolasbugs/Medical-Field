from email import policy
from email.parser import BytesParser
from io import BytesIO
import logging

from fastapi.testclient import TestClient
from pypdf import PdfReader
import jwt
from datetime import UTC, datetime, timedelta

from app.main import create_app
from test_api import ClinicalStub, DeliveryMemory, ENCOUNTER, ENCOUNTER_ID, MailCapture, PROFESSIONAL_ID, SECRET, bearer, client


def test_failed_send_records_unknown_without_logging_recipient_or_clinical_content(monkeypatch, caplog):
    class FailedMail:
        def send_pdf(self, recipient, encounter_id, pdf_bytes, filename):
            raise OSError("local capture unavailable")

    deliveries = DeliveryMemory()
    caplog.set_level(logging.INFO)
    response = client(monkeypatch, deliveries=deliveries, mail=FailedMail()).post(
        f"/atendimentos/{ENCOUNTER_ID}/envios", headers={"Authorization": f"Bearer {bearer()}",
            "Idempotency-Key": "dddddddd-dddd-4ddd-8ddd-dddddddddddd"},
        json={"recipient": "hospital@example.com", "confirmRecipient": True})

    assert response.status_code == 202
    assert response.json()["status"] == "unknown"
    assert deliveries.rows[0]["status"] == "unknown"
    assert "hospital@example.com" not in caplog.text
    assert "Pessoa Sintética" not in caplog.text


def test_invalid_recipient_is_rejected_before_creating_delivery(monkeypatch):
    deliveries = DeliveryMemory()
    response = client(monkeypatch, deliveries=deliveries).post(
        f"/atendimentos/{ENCOUNTER_ID}/envios", headers={"Authorization": f"Bearer {bearer()}",
            "Idempotency-Key": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"},
        json={"recipient": "not-an-email", "confirmRecipient": True})

    assert response.status_code == 422
    assert deliveries.rows == []
