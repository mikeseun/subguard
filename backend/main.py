import hashlib
import hmac
import os
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv()

VIBED_API_BASE = os.getenv("VIBED_API_BASE", "https://vibed.cards").rstrip("/")
VIBED_API_KEY = os.getenv("VIBED_API_KEY", "")
VIBED_WEBHOOK_SECRET = os.getenv("VIBED_WEBHOOK_SECRET", "")

app = FastAPI(title="SubGuard Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Lock this down to your frontend URL before demo day
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

CARDS: dict[str, dict[str, Any]] = {}
WEBHOOK_EVENTS: list[dict[str, Any]] = []


class CreateCardRequest(BaseModel):
    subscription_name: str
    client_ref: str = "subguard-user-1"
    idempotency_key: str
    extra_body: dict[str, Any] = {}


class SimulateTxRequest(BaseModel):
    amount_usd: float = 12.5
    merchant: str = "NETFLIX"
    outcome: str = "approved"


def verify_signature(raw_body: bytes, signature: str | None) -> bool:
    if not VIBED_WEBHOOK_SECRET or not signature:
        return False
    expected = hmac.new(
        VIBED_WEBHOOK_SECRET.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    provided = signature.removeprefix("sha256=").strip()
    return hmac.compare_digest(expected, provided)


@app.get("/health")
def health() -> dict[str, bool]:
    return {"ok": True}


@app.get("/api/state")
def get_state() -> dict[str, Any]:
    return {"cards": list(CARDS.values()), "events": WEBHOOK_EVENTS[-50:]}


@app.post("/api/cards")
async def create_card(req: CreateCardRequest) -> dict[str, Any]:
    if not VIBED_API_KEY:
        raise HTTPException(status_code=500, detail="VIBED_API_KEY missing")

    headers = {
        "Authorization": f"Bearer {VIBED_API_KEY}",
        "Idempotency-Key": req.idempotency_key,
        "Content-Type": "application/json",
    }
    body = {"client_ref": req.client_ref, "name": req.subscription_name, **req.extra_body}

    async with httpx.AsyncClient(timeout=20.0) as client:
        # Check /developers/docs or openapi.json for the exact /cards or /api/v1/cards path
        resp = await client.post(f"{VIBED_API_BASE}/cards", json=body, headers=headers)

    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)

    data = resp.json()
    card_id = data.get("id") or data.get("card_id") or req.idempotency_key
    CARDS[card_id] = {
        "id": card_id,
        "subscription_name": req.subscription_name,
        "client_ref": req.client_ref,
        "vibed": data,
    }
    return CARDS[card_id]


@app.post("/api/sandbox/cards/{card_id}/activate")
async def sandbox_activate(card_id: str) -> dict[str, Any]:
    headers = {"Authorization": f"Bearer {VIBED_API_KEY}"}
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            f"{VIBED_API_BASE}/sandbox/cards/{card_id}/activate",
            headers=headers,
        )
    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json()


@app.post("/api/sandbox/cards/{card_id}/transactions")
async def sandbox_transaction(card_id: str, req: SimulateTxRequest) -> dict[str, Any]:
    headers = {
        "Authorization": f"Bearer {VIBED_API_KEY}",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            f"{VIBED_API_BASE}/sandbox/cards/{card_id}/transactions",
            json=req.model_dump(),
            headers=headers,
        )
    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json()


@app.post("/webhooks/vibed")
async def vibed_webhook(
    request: Request,
    x_vibed_signature: str | None = Header(default=None),
    x_vibed_test: str | None = Header(default=None),
) -> dict[str, bool]:
    raw_body = await request.body()
    if not verify_signature(raw_body, x_vibed_signature):
        raise HTTPException(status_code=401, detail="Invalid signature")

    payload = await request.json()
    WEBHOOK_EVENTS.append(
        {
            "is_test": x_vibed_test == "1",
            "payload": payload,
        }
    )
    return {"received": True}
