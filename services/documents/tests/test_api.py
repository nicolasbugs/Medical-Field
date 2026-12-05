from datetime import UTC, datetime, timedelta
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from io import BytesIO

import jwt
from fastapi.testclient import TestClient
from pypdf import PdfReader
import pdfplumber

from app.main import create_app


SECRET = "test-secret-with-at-least-thirty-two-bytes"
ENCOUNTER_ID = "11111111-1111-4111-8111-111111111113"
PROFESSIONAL_ID = "22222222-2222-4222-8222-222222222222"
ENCOUNTER = {
    "id": ENCOUNTER_ID,
    "medicalRecordId": "11111111-1111-4111-8111-111111111112",
    "professionalId": PROFESSIONAL_ID,
    "occurredAt": "2026-12-05T12:00:00Z",
    "status": "open",
    "notes": "Atendimento sintético de demonstração",
    "version": 1,
    "person": {
        "id": "44444444-4444-4444-8444-444444444444",
        "identificationStatus": "pending",
        "fullName": "Pessoa Sintética",
    },
    "assessments": [{"id": "55555555-5555-4555-8555-555555555555", "observedAt": "2026-12-05T12:01:00Z",
        "heartRate": 78, "glasgowEye": 4, "glasgowVerbal": 5, "glasgowMotor": 6}],
    "triageAssessments": [{"id": "66666666-6666-4666-8666-666666666666", "protocolCode": "Manchester",
        "classificationCode": "Amarelo", "assessedAt": "2026-12-05T12:02:00Z"}],
    "medicationAdministrations": [{"id": "77777777-7777-4777-8777-777777777777",
        "medicationId": "88888888-8888-4888-8888-888888888888", "medicationLabel": "Solução sintética",
        "quantity": 1, "unit": "dose", "route": "oral", "administeredAt": "2026-12-05T12:03:00Z"}],
}


class ClinicalStub:
    def __init__(self, encounter=ENCOUNTER, encounters=None):
        self.encounter = encounter
        self.encounters = encounters or [{"id": ENCOUNTER_ID, "occurredAt": ENCOUNTER["occurredAt"],
            "personName": "Pessoa Sintética", "identificationStatus": "pending"}]

    def list_encounters(self, token):
        return self.encounters

    def get_encounter(self, encounter_id, token):
        if self.encounter is None or encounter_id != self.encounter["id"]:
            from app.clinical_client import EncounterNotFound

            raise EncounterNotFound
        return self.encounter


class DeliveryMemory:
    def __init__(self):
        self.rows = []
        self.by_key = {}

    def create(self, delivery):
        key = (delivery["requestedBy"], delivery["idempotencyKey"])
        if key in self.by_key:
            return {"created": False, "delivery": self.by_key[key]}
        self.by_key[key] = delivery
        self.rows.append(delivery)
        return {"created": True, "delivery": delivery}

    def find_by_key(self, professional_id, idempotency_key):
        return self.by_key.get((professional_id, idempotency_key))

    def complete(self, delivery_id, status):
        for row in self.rows:
            if row["id"] == delivery_id:
                row["status"] = status


class MailCapture:
    def __init__(self):
        self.messages = []

    def send_pdf(self, recipient, encounter_id, pdf_bytes, filename):
        message = EmailMessage()
        message["From"] = "medical-field@localhost"
        message["To"] = recipient
        message["Subject"] = f"Ficha do atendimento {encounter_id}"
        message.set_content("Ficha sintética de demonstração")
        message.add_attachment(pdf_bytes, maintype="application", subtype="pdf", filename=filename)
        self.messages.append(message.as_bytes(policy=policy.SMTP))


def bearer(scopes="documents:read documents:send clinical:read"):
    return jwt.encode({"sub": PROFESSIONAL_ID, "iss": "medical-field-test", "aud": ["documents-api", "clinical-api"],
        "scope": scopes, "exp": datetime.now(UTC) + timedelta(minutes=5)}, SECRET, algorithm="HS256")


def client(monkeypatch, *, clinical=None, deliveries=None, mail=None):
    monkeypatch.setenv("DOCUMENTS_JWT_SECRET", SECRET)
    monkeypatch.setenv("DOCUMENTS_JWT_ISSUER", "medical-field-test")
    monkeypatch.setenv("DOCUMENTS_JWT_AUDIENCE", "documents-api")
    app = create_app(clinical_client=clinical or ClinicalStub(), delivery_repository=deliveries or DeliveryMemory(),
        mail_sender=mail or MailCapture())
    return TestClient(app)


def pdf_text(content):
    return "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(content)).pages)


def test_download_returns_pdf_for_authorized_confirmed_encounter(monkeypatch):
    response = client(monkeypatch).get(f"/atendimentos/{ENCOUNTER_ID}/ficha.pdf",
        headers={"Authorization": f"Bearer {bearer()}"})

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF-")
    text = pdf_text(response.content)
    assert "Ficha de Atendimento" in text
    assert "Pessoa Sintética" in text
    assert "Atendimento sintético de demonstração" in text
    assert "Glasgow" in text
    assert "Manchester" in text
    assert "Solução sintética" in text
    assert "SpO2" in text
    assert "—" not in text
    assert "–" not in text


def test_pdf_table_header_paragraphs_use_white_text_on_blue(monkeypatch):
    response = client(monkeypatch).get(f"/atendimentos/{ENCOUNTER_ID}/ficha.pdf",
        headers={"Authorization": f"Bearer {bearer()}"})

    with pdfplumber.open(BytesIO(response.content)) as pdf:
        result = pdf.pages[0].search("Protocolo")[0]
        colors = {tuple(char["non_stroking_color"]) for char in result["chars"]}

    assert colors == {(1.0, 1.0, 1.0)}


def test_download_requires_read_permission(monkeypatch):
    app = client(monkeypatch)

    unauthorized = app.get(f"/atendimentos/{ENCOUNTER_ID}/ficha.pdf")
    forbidden = app.get(f"/atendimentos/{ENCOUNTER_ID}/ficha.pdf",
        headers={"Authorization": f"Bearer {bearer('documents:send clinical:read')}"})

    assert unauthorized.status_code == 401
    assert forbidden.status_code == 403


def test_download_rejects_encounter_absent_from_clinical_api(monkeypatch):
    response = client(monkeypatch, clinical=ClinicalStub(encounter=None)).get(
        f"/atendimentos/{ENCOUNTER_ID}/ficha.pdf", headers={"Authorization": f"Bearer {bearer()}"})

    assert response.status_code == 404


def test_send_requires_explicit_recipient_confirmation(monkeypatch):
    mail = MailCapture()
    deliveries = DeliveryMemory()
    response = client(monkeypatch, deliveries=deliveries, mail=mail).post(f"/atendimentos/{ENCOUNTER_ID}/envios",
        headers={"Authorization": f"Bearer {bearer()}", "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"},
        json={"recipient": "hospital@example.com", "confirmRecipient": False})

    assert response.status_code == 400
    assert mail.messages == []
    assert deliveries.rows == []


def test_send_attaches_pdf_to_test_mailbox_and_records_acceptance(monkeypatch):
    mail = MailCapture()
    deliveries = DeliveryMemory()
    response = client(monkeypatch, deliveries=deliveries, mail=mail).post(f"/atendimentos/{ENCOUNTER_ID}/envios",
        headers={"Authorization": f"Bearer {bearer()}", "Idempotency-Key": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"},
        json={"recipient": "hospital@example.com", "confirmRecipient": True})

    assert response.status_code == 202, response.text
    assert response.json()["status"] == "accepted"
    assert len(deliveries.rows) == 1
    assert deliveries.rows[0]["status"] == "accepted"
    assert len(mail.messages) == 1
    message = BytesParser(policy=policy.default).parsebytes(mail.messages[0])
    assert str(message["To"]) == "hospital@example.com"
    attachment = next(message.iter_attachments())
    assert attachment.get_content_type() == "application/pdf"
    assert pdf_text(attachment.get_content()).find("Pessoa Sintética") >= 0


def test_portal_list_uses_authorized_clinical_encounter_list(monkeypatch):
    response = client(monkeypatch).get("/atendimentos", headers={"Authorization": f"Bearer {bearer()}"})

    assert response.status_code == 200
    assert response.json()[0]["id"] == ENCOUNTER_ID
    assert response.json()[0]["identificationStatus"] == "pending"


def test_portal_preflight_allows_idempotency_key_header(monkeypatch):
    monkeypatch.setenv("DOCUMENTS_PORTAL_ORIGIN", "http://localhost:5173")
    response = client(monkeypatch).options(f"/atendimentos/{ENCOUNTER_ID}/envios", headers={
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type,idempotency-key",
    })

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "idempotency-key" in response.headers["access-control-allow-headers"].lower()
