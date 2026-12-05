from test_api import ENCOUNTER, ENCOUNTER_ID, MailCapture, bearer, client


class IdempotentMemory:
    def __init__(self, *, fail_accept_once=False):
        self.rows = []
        self.by_key = {}
        self.fail_accept_once = fail_accept_once

    def create(self, delivery):
        key = (delivery["requestedBy"], delivery.get("idempotencyKey"))
        if key in self.by_key:
            return {"created": False, "delivery": self.by_key[key]}
        self.by_key[key] = delivery
        self.rows.append(delivery)
        return {"created": True, "delivery": delivery}

    def find_by_key(self, professional_id, idempotency_key):
        row = self.by_key.get((professional_id, idempotency_key))
        return row

    def complete(self, delivery_id, status):
        if status == "accepted" and self.fail_accept_once:
            self.fail_accept_once = False
            raise OSError("synthetic database write failure")
        for row in self.rows:
            if row["id"] == delivery_id:
                row["status"] = status


def send(api, key=None, recipient="hospital@example.com"):
    headers = {"Authorization": f"Bearer {bearer()}"}
    if key is not None:
        headers["Idempotency-Key"] = key
    return api.post(f"/atendimentos/{ENCOUNTER_ID}/envios", headers=headers,
        json={"recipient": recipient, "confirmRecipient": True})


def test_send_requires_an_idempotency_key(monkeypatch):
    response = send(client(monkeypatch), key=None)

    assert response.status_code == 400
    assert response.json()["detail"] == "idempotency_key_required"


def test_same_key_replays_result_without_sending_a_second_message(monkeypatch):
    deliveries = IdempotentMemory()
    mail = MailCapture()
    api = client(monkeypatch, deliveries=deliveries, mail=mail)
    api1 = send(api, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
    api2 = send(api, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")

    assert api1.status_code == api2.status_code == 202
    assert api1.json()["id"] == api2.json()["id"]
    assert api2.json()["status"] == "accepted"
    assert len(mail.messages) == 1
    assert len(deliveries.rows) == 1


def test_same_key_with_changed_recipient_returns_conflict_without_sending(monkeypatch):
    deliveries = IdempotentMemory()
    mail = MailCapture()
    api = client(monkeypatch, deliveries=deliveries, mail=mail)
    key = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    first = send(api, key, "hospital@example.com")
    conflict = send(api, key, "other@example.com")

    assert first.status_code == 202
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == "idempotency_key_conflict"
    assert len(mail.messages) == 1


def test_pending_result_replay_does_not_resend_after_acceptance_audit_failure(monkeypatch):
    deliveries = IdempotentMemory(fail_accept_once=True)
    mail = MailCapture()
    api = client(monkeypatch, deliveries=deliveries, mail=mail)
    api.raise_server_exceptions = False
    key = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
    first = send(api, key)
    repeated = send(api, key)

    assert first.status_code == repeated.status_code == 202
    assert first.json()["status"] == repeated.json()["status"] == "pending"
    assert len(mail.messages) == 1
    assert len(deliveries.rows) == 1


def test_accepted_replay_does_not_depend_on_the_clinical_api_again(monkeypatch):
    class ClinicalOnce:
        calls = 0

        def list_encounters(self, token):
            return []

        def get_encounter(self, encounter_id, token):
            self.calls += 1
            if self.calls > 1:
                raise OSError("clinical service unavailable")
            return ENCOUNTER

    clinical = ClinicalOnce()
    deliveries = IdempotentMemory()
    mail = MailCapture()
    api = client(monkeypatch, clinical=clinical, deliveries=deliveries, mail=mail)
    key = "ffffffff-ffff-4fff-8fff-ffffffffffff"
    first = send(api, key)
    repeated = send(api, key)

    assert first.status_code == repeated.status_code == 202
    assert first.json()["id"] == repeated.json()["id"]
    assert repeated.json()["status"] == "accepted"
    assert clinical.calls == 1
    assert len(mail.messages) == 1
