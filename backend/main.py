"""SubGuard backend: one Vibed virtual card per subscription (sandbox only).

The card list is read from Vibed every time, so nothing is lost on a restart.
"""
import asyncio
import hashlib
import hmac
import json
import os
import re
import uuid
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

load_dotenv()

VIBED_API_BASE = os.getenv("VIBED_API_BASE", "https://vibed.cards/api/v1").rstrip("/")
VIBED_API_KEY = os.getenv("VIBED_API_KEY", "")
VIBED_WEBHOOK_SECRET = os.getenv("VIBED_WEBHOOK_SECRET", "")
APP_ACCESS_TOKEN = os.getenv("APP_ACCESS_TOKEN", "")
REF = "subguard_"  # client_ref is "subguard_<monthly cents>", plus "_once" for a free trial

app = FastAPI(title="SubGuard Backend")


class CreateCardRequest(BaseModel):
    subscription_name: str
    monthly_amount: float
    idempotency_key: str
    free_trial: bool = False


def require_token(authorization: str | None = Header(default=None)) -> None:
    if not APP_ACCESS_TOKEN:
        raise HTTPException(503, "APP_ACCESS_TOKEN is not set on the server")
    given = (authorization or "").removeprefix("Bearer ")
    if not hmac.compare_digest(given.encode(), APP_ACCESS_TOKEN.encode()):
        raise HTTPException(401, "Wrong access code")


async def vibed(method: str, path: str, body: dict | None = None, key: str | None = None) -> dict[str, Any]:
    if not VIBED_API_KEY.startswith("vbd_test_"):
        raise HTTPException(500, "Set VIBED_API_KEY to a vbd_test_ key")
    headers = {"Authorization": f"Bearer {VIBED_API_KEY}"}
    if method == "POST":
        headers["Idempotency-Key"] = key or str(uuid.uuid4())
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.request(method, f"{VIBED_API_BASE}{path}", headers=headers,
                                        json=(body or {}) if method == "POST" else None)
        data = resp.json() if resp.content else {}
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "Could not get an answer from Vibed")
    if resp.status_code >= 400:
        error = data.get("error") if isinstance(data, dict) else None
        message = error.get("message") or error.get("code") if isinstance(error, dict) else error
        raise HTTPException(resp.status_code if resp.status_code != 401 else 502,
                            f"Vibed: {message or resp.status_code}")
    return data


def safe_id(card_id: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", card_id):
        raise HTTPException(400, "Bad card id")
    return card_id


async def get_card(card_id: str) -> dict[str, Any]:
    data = await vibed("GET", f"/cards/{safe_id(card_id)}")
    return data.get("card", data)


def is_frozen(card: dict[str, Any]) -> bool:
    return bool(card.get("frozen")) or card.get("status") == "frozen"


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True}


def parse_ref(ref: Any) -> tuple[int, bool] | None:
    """(monthly cents, is free trial), or None if this is not a SubGuard card."""
    match = re.fullmatch(rf"{REF}(\d+)(_once)?", str(ref or ""))
    return (int(match[1]), bool(match[2])) if match else None


async def transactions(card_id: str) -> list[dict[str, Any]]:
    return (await vibed("GET", f"/cards/{safe_id(card_id)}/transactions")).get("data", [])


async def freeze_if_used(card_id: str) -> None:
    """Freeze a free-trial card when its newest transaction is an approved purchase.

    Only the newest one counts, so a later top-up does not refreeze an unfrozen card.
    """
    card = await get_card(card_id)
    info = parse_ref(card.get("client_ref"))
    if not info or not info[1] or is_frozen(card):
        return
    txs = await transactions(card_id)
    if not txs:
        return
    latest = max(txs, key=lambda t: str(t.get("date") or ""))
    declined = latest.get("decline_reason") or re.search("declin|fail", str(latest.get("status")), re.I)
    if float(latest.get("amount_usd") or 0) < 0 and not declined:
        await vibed("POST", f"/cards/{safe_id(card_id)}/freeze")


@app.get("/api/state", dependencies=[Depends(require_token)])
async def state() -> dict[str, Any]:
    listed = (await vibed("GET", "/cards")).get("data", [])
    ours = [(item, info) for item in listed if (info := parse_ref(item.get("client_ref")))]
    limit = asyncio.Semaphore(4)  # a few at a time, to go easy on Vibed

    async def load(item: dict, info: tuple[int, bool]) -> tuple[dict, list]:
        async with limit:
            detail, txs = await asyncio.gather(get_card(item["id"]), transactions(item["id"]))
        card = {**item, **detail}
        name = card.get("name") or "Subscription"
        return ({
            "id": card["id"], "name": name, "last4": card.get("last4") or "----",
            "monthly_amount": info[0] / 100, "free_trial": info[1],
            "frozen": is_frozen(card), "balance_usd": card.get("balance_usd"),
        }, [{**tx, "card_name": name} for tx in txs])

    loaded = await asyncio.gather(*(load(item, info) for item, info in ours))
    events = [event for _, txs in loaded for event in txs]
    events.sort(key=lambda e: str(e.get("date") or ""), reverse=True)
    return {"cards": [card for card, _ in loaded], "events": events[:30]}


@app.post("/api/cards", dependencies=[Depends(require_token)])
async def create_card(req: CreateCardRequest) -> dict[str, Any]:
    name = req.subscription_name.strip()[:50]
    if not name or not 0 < req.monthly_amount <= 500:
        raise HTTPException(400, "Enter a name and an amount between $0.01 and $500")
    # "online" cards need no phone number and have no switch-on wait.
    data = await vibed("POST", "/cards", {
        "type": "online", "name": name,
        "client_ref": f"{REF}{round(req.monthly_amount * 100)}{'_once' if req.free_trial else ''}",
    }, key=req.idempotency_key)
    card_id = data.get("card", data).get("id")
    if not card_id:
        raise HTTPException(502, "Vibed is still making the card. Refresh in a minute.")
    # Load enough for one month (online cards: at least $5).
    await vibed("POST", f"/cards/{safe_id(card_id)}/topup",
                {"amount": max(round(req.monthly_amount, 2), 5)}, key=f"{req.idempotency_key}-topup")
    return {"id": card_id}


@app.post("/api/cards/{card_id}/freeze", dependencies=[Depends(require_token)])
async def freeze(card_id: str) -> dict[str, Any]:
    return await vibed("POST", f"/cards/{safe_id(card_id)}/freeze")


@app.post("/api/cards/{card_id}/unfreeze", dependencies=[Depends(require_token)])
async def unfreeze(card_id: str) -> dict[str, Any]:
    return await vibed("POST", f"/cards/{safe_id(card_id)}/unfreeze")


@app.post("/api/cards/{card_id}/test-charge", dependencies=[Depends(require_token)])
async def test_charge(card_id: str) -> dict[str, Any]:
    card = await get_card(card_id)
    info = parse_ref(card.get("client_ref"))
    amount = info[0] / 100 if info else 10
    # Always ask for "approved": Vibed itself declines the charge if the card is frozen.
    result = await vibed("POST", f"/sandbox/cards/{safe_id(card_id)}/transactions", {
        "amount_usd": amount, "merchant": (card.get("name") or "TEST").upper(),
        "outcome": "approved",
    })
    await freeze_if_used(card_id)  # works even if no webhook is set up
    return result


@app.post("/api/cards/{card_id}/pay-solana", dependencies=[Depends(require_token)])
async def pay_solana(card_id: str) -> dict[str, Any]:
    """Make a Vibed checkout that tops up this card with USDC on Solana."""
    card = await get_card(card_id)
    info = parse_ref(card.get("client_ref"))
    if not info:
        raise HTTPException(404, "Not a SubGuard card")
    data = await vibed("POST", "/payments", {
        "type": "topup", "card_id": safe_id(card_id),
        "amount_usd": max(info[0] / 100, 5), "client_ref": card["client_ref"],
    })
    payment = data.get("payment", data)
    url = str(payment.get("checkout_url") or "")
    if url.startswith("/"):  # a path on Vibed's own site
        url = f"https://vibed.cards{url}"
    if not url.startswith("https://"):
        # Field names only, so no payment details end up in the log.
        print("No checkout link from Vibed. Fields received:", sorted(payment), flush=True)
    return {"id": payment.get("id"), "pay_amount": payment.get("pay_amount"), "checkout_url": url}


@app.post("/api/payments/{payment_id}/simulate", dependencies=[Depends(require_token)])
async def simulate_payment(payment_id: str) -> dict[str, Any]:
    # Sandbox only: vibed() refuses any key that is not vbd_test_.
    return await vibed("POST", f"/sandbox/payments/{safe_id(payment_id)}/pay")


@app.post("/webhooks/vibed")
async def webhook(request: Request, x_vibed_signature: str | None = Header(default=None)) -> dict[str, Any]:
    if not VIBED_WEBHOOK_SECRET:
        raise HTTPException(503, "Webhook secret is not set")
    raw = await request.body()
    expected = hmac.new(VIBED_WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), (x_vibed_signature or "").strip().encode()):
        raise HTTPException(401, "Invalid webhook signature")
    try:
        event = json.loads(raw)
    except ValueError:
        raise HTTPException(400, "Bad JSON")
    if event.get("type") == "card.transaction":
        card_id = (event.get("data") or {}).get("card_id")
        if card_id:
            await freeze_if_used(str(card_id))
    return {"received": True}


FRONTEND = Path(__file__).resolve().parent.parent / "frontend"
app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")
