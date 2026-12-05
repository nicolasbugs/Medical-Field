from datetime import UTC, datetime
from uuid import uuid4

import psycopg


class PostgresDeliveryRepository:
    def __init__(self, database_url):
        if not database_url:
            raise ValueError("DOCUMENTS_DATABASE_URL is required")
        self.database_url = database_url

    def find_by_key(self, professional_id, idempotency_key):
        with psycopg.connect(self.database_url) as connection:
            row = connection.execute(
                """SELECT id, requested_by, idempotency_key, encounter_id, recipient, status, requested_at
                FROM documents.deliveries WHERE requested_by = %s AND idempotency_key = %s""",
                (professional_id, idempotency_key),
            ).fetchone()
        return self._delivery_from_row(row) if row else None

    def create(self, delivery):
        with psycopg.connect(self.database_url) as connection:
            cursor = connection.execute(
                """INSERT INTO documents.deliveries
                (id, requested_by, idempotency_key, encounter_id, recipient, status, requested_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (requested_by, idempotency_key) DO NOTHING
                RETURNING id, requested_by, idempotency_key, encounter_id, recipient, status, requested_at""",
                (delivery["id"], delivery["requestedBy"], delivery["idempotencyKey"], delivery["encounterId"],
                 delivery["recipient"], delivery["status"], delivery["requestedAt"]),
            )
            row = cursor.fetchone()
            created = row is not None
            if not created:
                row = connection.execute(
                    """SELECT id, requested_by, idempotency_key, encounter_id, recipient, status, requested_at
                    FROM documents.deliveries WHERE requested_by = %s AND idempotency_key = %s""",
                    (delivery["requestedBy"], delivery["idempotencyKey"]),
                ).fetchone()
            return {"created": created, "delivery": self._delivery_from_row(row)}

    def complete(self, delivery_id, status):
        with psycopg.connect(self.database_url) as connection:
            connection.execute(
                """UPDATE documents.deliveries SET status = %s,
                completed_at = CASE WHEN %s IN ('accepted', 'failed') THEN %s ELSE NULL END WHERE id = %s""",
                (status, status, datetime.now(UTC), delivery_id),
            )

    @staticmethod
    def _delivery_from_row(row):
        return {
            "id": str(row[0]), "requestedBy": str(row[1]), "idempotencyKey": str(row[2]),
            "encounterId": str(row[3]), "recipient": row[4], "status": row[5], "requestedAt": row[6],
        }

    def log_access(self, event):
        with psycopg.connect(self.database_url) as connection:
            connection.execute(
                """INSERT INTO documents.http_access_logs
                (id, request_id, occurred_at, client_ip, professional_id, method, route, status_code, duration_ms)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (str(uuid4()), event["request_id"], event["occurred_at"], event["client_ip"],
                 event["professional_id"], event["method"], event["route"], event["status_code"], event["duration_ms"]),
            )
