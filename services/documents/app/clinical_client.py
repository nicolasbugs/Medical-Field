import httpx


class EncounterNotFound(Exception):
    pass


class ClinicalAccessDenied(Exception):
    pass


class ClinicalApiUnavailable(Exception):
    pass


class ClinicalApiClient:
    def __init__(self, base_url):
        self.client = httpx.Client(base_url=base_url, timeout=10.0, follow_redirects=False)

    def list_encounters(self, token):
        response = self.client.get("/atendimentos", headers={"Authorization": f"Bearer {token}"})
        if response.status_code in (401, 403):
            raise ClinicalAccessDenied
        if response.status_code >= 500:
            raise ClinicalApiUnavailable
        response.raise_for_status()
        return response.json()

    def get_encounter(self, encounter_id, token):
        response = self.client.get(f"/atendimentos/{encounter_id}", headers={"Authorization": f"Bearer {token}"})
        if response.status_code == 404:
            raise EncounterNotFound
        if response.status_code in (401, 403):
            raise ClinicalAccessDenied
        if response.status_code >= 500:
            raise ClinicalApiUnavailable
        response.raise_for_status()
        return response.json()
