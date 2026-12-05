from datetime import UTC, datetime

import app.repository as repository_module
from app.repository import PostgresDeliveryRepository


class Cursor:
    def __init__(self, row):
        self.row = row

    def fetchone(self):
        return self.row


class Connection:
    def __init__(self, results):
        self.results = list(results)
        self.queries = []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def execute(self, statement, params):
        self.queries.append((statement, params))
        result = self.results.pop(0) if self.results else None
        return Cursor(result)


def delivery():
    return {
        "id": "11111111-1111-4111-8111-111111111111",
        "requestedBy": "22222222-2222-4222-8222-222222222222",
        "idempotencyKey": "33333333-3333-4333-8333-333333333333",
        "encounterId": "44444444-4444-4444-8444-444444444444",
        "recipient": "hospital@example.com",
        "status": "pending",
        "requestedAt": datetime(2026, 12, 5, tzinfo=UTC),
    }


def row(item=None, status="pending"):
    item = item or delivery()
    return (item["id"], item["requestedBy"], item["idempotencyKey"], item["encounterId"],
        item["recipient"], status, item["requestedAt"])


def test_create_persists_idempotency_key_with_unique_conflict_target(monkeypatch):
    connection = Connection([row()])
    monkeypatch.setattr(repository_module.psycopg, "connect", lambda _: connection)

    result = PostgresDeliveryRepository("postgresql://test").create(delivery())

    assert result["created"] is True
    assert result["delivery"]["idempotencyKey"] == delivery()["idempotencyKey"]
    statement, params = connection.queries[0]
    assert "ON CONFLICT (requested_by, idempotency_key) DO NOTHING" in statement
    assert params[2] == delivery()["idempotencyKey"]


def test_duplicate_creation_reads_existing_state_without_inserting_again(monkeypatch):
    connection = Connection([None, row(status="unknown")])
    monkeypatch.setattr(repository_module.psycopg, "connect", lambda _: connection)

    result = PostgresDeliveryRepository("postgresql://test").create(delivery())

    assert result["created"] is False
    assert result["delivery"]["status"] == "unknown"
    assert len(connection.queries) == 2
    assert "SELECT id, requested_by, idempotency_key" in connection.queries[1][0]
    assert connection.queries[1][1] == (delivery()["requestedBy"], delivery()["idempotencyKey"])


def test_lookup_returns_actor_keyed_existing_delivery(monkeypatch):
    connection = Connection([row(status="accepted")])
    monkeypatch.setattr(repository_module.psycopg, "connect", lambda _: connection)

    result = PostgresDeliveryRepository("postgresql://test").find_by_key(
        delivery()["requestedBy"], delivery()["idempotencyKey"])

    assert result["status"] == "accepted"
    assert connection.queries[0][1] == (delivery()["requestedBy"], delivery()["idempotencyKey"])
