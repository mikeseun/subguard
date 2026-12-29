import hashlib
import hmac
import json
import os
from datetime import datetime, timezone
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv()

VIBED_API_BASE = os.getenv("VIBED_API_BASE", "https://vibed.cards/api/v1").rstrip("/")
VIBED_API_KEY = os.getenv("VIBED_API_KEY", "")
VIBED_WEBHOOK_SECRET = os.getenv("VIBED_WEBHOOK_SECRET", "")

app = FastAPI(title="SubGuard Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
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
    phone: str | None = None
    extra_body: dict[str, Any] = {}


class SimulateTxRequest(BaseModel):
    amount_usd: float = 12.5
    merchant: str = "NETFLIX"
    outcome: str = "approved"


def _headers() -> dict[str, str]:
    if not VIBED_API_KEY:
        raise HTTPException(status_code=500, detail="VIBED_API_KEY is not set in .env")
    return {
        "Authorization": f"Bearer {VIBED_API_KEY}",
        "Content-Type": "application/json",
    }


def _extract_card(payload: dict[str, Any]) -> dict[str, Any]:
    if isinstance(payload.get("card"), dict):
        return payload["card"]
    return payload


def verify_signature(raw_body: bytes, signature: str | None) -> bool:
    if not VIBED_WEBHOOK_SECRET or not signature:
        return False
    expected = hmac.new(
        VIBED_WEBHOOK_SECRET.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    cleaned_sig = signature.strip()
    if cleaned_sig.startswith("sha256="):
        cleaned_sig = cleaned_sig.split("=", 1)[1]
    return hmac.compare_digest(expected, cleaned_sig)


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "webhook_secret_configured": bool(VIBED_WEBHOOK_SECRET),
        "cards_count": len(CARDS),
        "events_count": len(WEBHOOK_EVENTS),
    }


@app.get("/api/state")
def get_state() -> dict[str, Any]:
    return {
        "cards": list(CARDS.values()),
        "events": WEBHOOK_EVENTS,
    }


@app.post("/api/cards")
async def create_card(req: CreateCardRequest) -> dict[str, Any]:
    body: dict[str, Any] = {
        "client_ref": req.client_ref,
        "idempotency_key": req.idempotency_key,
        **req.extra_body,
    }
    if req.phone:
        body["phone"] = req.phone

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(f"{VIBED_API_BASE}/cards", headers=_headers(), json=body)

    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)

    data = resp.json()
    card_obj = _extract_card(data)
    card_id = card_obj.get("id")
    if not card_id:
        raise HTTPException(status_code=502, detail=f"Missing card.id in Vibed response: {data}")

    record = {
        "id": card_id,
        "status": card_obj.get("status", "created"),
        "last4": card_obj.get("last4"),
        "frozen": bool(card_obj.get("frozen", False)),
        "subscription_name": req.subscription_name,
        "client_ref": req.client_ref,
        "vibed": card_obj,
    }
    CARDS[card_id] = record
    return record


async def _card_action(card_id: str, action: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(f"{VIBED_API_BASE}/cards/{card_id}/{action}", headers=_headers())

    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)

    data = resp.json()
    card_obj = _extract_card(data)
    existing = CARDS.get(card_id, {"id": card_id, "subscription_name": "Unknown", "client_ref": ""})
    existing["status"] = card_obj.get("status", existing.get("status", action))
    existing["frozen"] = bool(card_obj.get("frozen", action == "freeze"))
    existing["last4"] = card_obj.get("last4", existing.get("last4"))
    existing["vibed"] = card_obj
    CARDS[card_id] = existing
    return existing


@app.post("/api/cards/{card_id}/freeze")
async def freeze_card(card_id: str) -> dict[str, Any]:
    return await _card_action(card_id, "freeze")


@app.post("/api/cards/{card_id}/unfreeze")
async def unfreeze_card(card_id: str) -> dict[str, Any]:
    return await _card_action(card_id, "unfreeze")


@app.post("/api/cards/{card_id}/close")
async def close_card(card_id: str) -> dict[str, Any]:
    return await _card_action(card_id, "close")


@app.post("/api/sandbox/cards/{card_id}/activate")
async def sandbox_activate_card(card_id: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            f"{VIBED_API_BASE}/sandbox/cards/{card_id}/activate",
            headers=_headers(),
        )
    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)

    data = resp.json()
    card_obj = _extract_card(data)
    if card_id in CARDS:
        CARDS[card_id]["status"] = card_obj.get("status", "active")
        CARDS[card_id]["frozen"] = bool(card_obj.get("frozen", False))
        CARDS[card_id]["last4"] = card_obj.get("last4", CARDS[card_id].get("last4"))
        CARDS[card_id]["vibed"] = card_obj
    return data


@app.post("/api/sandbox/cards/{card_id}/transactions")
async def sandbox_simulate_tx(card_id: str, req: SimulateTxRequest) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            f"{VIBED_API_BASE}/sandbox/cards/{card_id}/transactions",
            headers=_headers(),
            json=req.model_dump(),
        )
    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text)

    data = resp.json()
    WEBHOOK_EVENTS.insert(
        0,
        {
            "source": "sandbox_simulation",
            "card_id": card_id,
            "merchant": req.merchant,
            "amount_usd": req.amount_usd,
            "outcome": req.outcome,
            "received_at": datetime.now(timezone.utc).isoformat(),
            "payload": data,
        },
    )
    return data


@app.post("/webhooks/vibed")
async def vibed_webhook(
    request: Request,
    x_vibed_signature: str | None = Header(default=None),
) -> dict[str, Any]:
    raw_body = await request.body()

    if VIBED_WEBHOOK_SECRET and not verify_signature(raw_body, x_vibed_signature):
        raise HTTPException(status_code=401, detail="Invalid webhook signature")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except json.JSONDecodeError:
        payload = {"raw": raw_body.decode("utf-8", errors="replace")}

    WEBHOOK_EVENTS.insert(
        0,
        {
            "source": "vibed_webhook",
            "verified": bool(VIBED_WEBHOOK_SECRET),
            "received_at": datetime.now(timezone.utc).isoformat(),
            "payload": payload,
        },
    )
    return {"received": True}
