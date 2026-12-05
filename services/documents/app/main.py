from datetime import UTC, datetime
from email_validator import EmailNotValidError, validate_email
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field
from uuid import UUID, uuid4
import json
import jwt
import logging
import time

from app.clinical_client import ClinicalAccessDenied, ClinicalApiClient, ClinicalApiUnavailable, EncounterNotFound
from app.config import Settings
from app.email_adapter import SmtpMailSender
from app.pdf import render_encounter_pdf
from app.repository import PostgresDeliveryRepository


logger = logging.getLogger("medical_field.documents")


class SendRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    recipient: str
    confirm_recipient: bool = Field(alias="confirmRecipient")


def _authorize(request: Request, settings: Settings, required_scope: str):
    authorization = request.headers.get("Authorization", "").split()
    if len(authorization) != 2 or authorization[0].lower() != "bearer":
        raise HTTPException(status_code=401, detail="unauthorized", headers={"WWW-Authenticate": "Bearer"})
    token = authorization[1]
    try:
        claims = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"], issuer=settings.jwt_issuer,
            audience=settings.jwt_audience, options={"require": ["sub", "exp", "iss", "aud"]})
    except jwt.InvalidTokenError as error:
        raise HTTPException(status_code=401, detail="unauthorized", headers={"WWW-Authenticate": "Bearer"}) from error
    subject = claims.get("sub", "")
    try:
        subject = str(UUID(subject))
    except (ValueError, AttributeError, TypeError) as error:
        raise HTTPException(status_code=401, detail="unauthorized", headers={"WWW-Authenticate": "Bearer"}) from error
    scopes = set(str(claims.get("scope", "")).split())
    if required_scope not in scopes or "clinical:read" not in scopes:
        raise HTTPException(status_code=403, detail="forbidden")
    request.state.professional_id = subject
    return token, subject


def _clinical_error(error):
    if isinstance(error, EncounterNotFound):
        return HTTPException(status_code=404, detail="encounter_not_found")
    if isinstance(error, ClinicalAccessDenied):
        return HTTPException(status_code=403, detail="clinical_access_denied")
    return HTTPException(status_code=502, detail="clinical_api_unavailable")


def _fetch_encounter(client, encounter_id, token):
    try:
        return client.get_encounter(encounter_id, token)
    except (EncounterNotFound, ClinicalAccessDenied, ClinicalApiUnavailable) as error:
        raise _clinical_error(error) from error
    except Exception as error:
        raise HTTPException(status_code=502, detail="clinical_api_unavailable") from error


def create_app(*, clinical_client=None, delivery_repository=None, mail_sender=None, settings=None):
    settings = settings or Settings.from_environment()
    settings.validate_auth()
    settings.validate_smtp()
    if clinical_client is None:
        clinical_client = ClinicalApiClient(settings.clinical_api_url)
    if delivery_repository is None:
        delivery_repository = PostgresDeliveryRepository(settings.database_url)
    if mail_sender is None:
        mail_sender = SmtpMailSender(settings.smtp_host, settings.smtp_port, settings.sender)

    app = FastAPI(title="Medical-Field · Documentos", docs_url=None, redoc_url=None)
    if settings.portal_origin:
        app.add_middleware(CORSMiddleware, allow_origins=[settings.portal_origin], allow_methods=["GET", "POST"],
            allow_headers=["Authorization", "Content-Type", "Idempotency-Key"])

    @app.middleware("http")
    async def access_log(request: Request, call_next):
        started = time.perf_counter()
        request_id = str(uuid4())
        request.state.professional_id = None
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        route = getattr(request.scope.get("route"), "path", "unmatched")
        event = {
            "event": "http_request", "request_id": request_id, "occurred_at": datetime.now(UTC).isoformat(),
            "client_ip": request.client.host if request.client else None,
            "professional_id": request.state.professional_id, "method": request.method, "route": route,
            "status_code": response.status_code, "duration_ms": round((time.perf_counter() - started) * 1000),
        }
        logger.info(json.dumps(event, separators=(",", ":")))
        if hasattr(delivery_repository, "log_access"):
            try:
                delivery_repository.log_access(event)
            except Exception:
                logger.error("http_access_log_write_failed", extra={"request_id": request_id})
        return response

    @app.get("/atendimentos")
    def list_encounters(request: Request):
        token, _ = _authorize(request, settings, "documents:read")
        try:
            encounters = clinical_client.list_encounters(token)
        except ClinicalAccessDenied as error:
            raise _clinical_error(error) from error
        except Exception as error:
            raise HTTPException(status_code=502, detail="clinical_api_unavailable") from error
        return encounters

    @app.get("/atendimentos/{encounter_id}/ficha.pdf")
    def download_encounter_pdf(encounter_id: str, request: Request):
        token, _ = _authorize(request, settings, "documents:read")
        encounter = _fetch_encounter(clinical_client, encounter_id, token)
        content = render_encounter_pdf(encounter)
        return Response(content, media_type="application/pdf", headers={
            "Content-Disposition": f'attachment; filename="ficha-atendimento-{encounter_id}.pdf"',
        })

    @app.post("/atendimentos/{encounter_id}/envios", status_code=202)
    def send_encounter_pdf(encounter_id: str, data: SendRequest, request: Request):
        token, professional_id = _authorize(request, settings, "documents:send")
        if not data.confirm_recipient:
            raise HTTPException(status_code=400, detail="recipient_confirmation_required")
        try:
            recipient = validate_email(data.recipient, check_deliverability=False).normalized
        except EmailNotValidError as error:
            raise HTTPException(status_code=422, detail="invalid_recipient") from error
        try:
            idempotency_key = str(UUID(request.headers.get("Idempotency-Key", "")))
        except ValueError as error:
            raise HTTPException(status_code=400, detail="idempotency_key_required") from error
        existing = delivery_repository.find_by_key(professional_id, idempotency_key)
        if existing:
            if existing["encounterId"] != encounter_id or existing["recipient"] != recipient:
                raise HTTPException(status_code=409, detail="idempotency_key_conflict")
            return {"id": existing["id"], "encounterId": encounter_id, "status": existing["status"],
                "requestedAt": existing["requestedAt"]}
        encounter = _fetch_encounter(clinical_client, encounter_id, token)
        pdf_bytes = render_encounter_pdf(encounter)
        delivery_id = str(uuid4())
        requested_at = datetime.now(UTC)
        reservation = delivery_repository.create({"id": delivery_id, "requestedBy": professional_id,
            "idempotencyKey": idempotency_key, "encounterId": encounter_id, "recipient": recipient,
            "status": "pending", "requestedAt": requested_at})
        delivery = reservation["delivery"]
        if delivery["encounterId"] != encounter_id or delivery["recipient"] != recipient:
            raise HTTPException(status_code=409, detail="idempotency_key_conflict")
        if not reservation["created"]:
            return {"id": delivery["id"], "encounterId": encounter_id, "status": delivery["status"],
                "requestedAt": delivery["requestedAt"]}
        delivery_id = delivery["id"]
        filename = f"ficha-atendimento-{encounter_id}.pdf"
        try:
            mail_sender.send_pdf(recipient, encounter_id, pdf_bytes, filename)
        except Exception:
            try:
                delivery_repository.complete(delivery_id, "unknown")
                status = "unknown"
            except Exception:
                logger.error("document_delivery_result_write_failed", extra={"request_id": request.state.request_id})
                status = "pending"
            return {"id": delivery_id, "encounterId": encounter_id, "status": status,
                "requestedAt": delivery["requestedAt"]}
        try:
            delivery_repository.complete(delivery_id, "accepted")
            status = "accepted"
        except Exception:
            logger.error("document_delivery_result_write_failed", extra={"request_id": request.state.request_id})
            status = "pending"
        return {"id": delivery_id, "encounterId": encounter_id, "status": status,
            "requestedAt": delivery["requestedAt"]}

    return app
