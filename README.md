# SubGuard

One virtual card per subscription. Freeze the card and the next charge is declined.
Built on the Vibed Cards API. **Sandbox only: no real money.**

## Run it

    pip install -r backend/requirements.txt
    cp backend/.env.example backend/.env    # then fill it in
    cd backend && uvicorn main:app

Open http://127.0.0.1:8000 and enter your access code.

## Put it online (Render web service)

- Build command: `pip install -r backend/requirements.txt`
- Start command: `uvicorn main:app --app-dir backend --host 0.0.0.0 --port $PORT`
- Environment variables: `VIBED_API_KEY`, `APP_ACCESS_TOKEN`, `VIBED_WEBHOOK_SECRET`
- Webhook URL (optional) in the Vibed dashboard: `https://YOUR-APP/webhooks/vibed`

## Limits

- One shared access code, no user accounts.
- In the sandbox the app chooses the test charge's outcome (declined when frozen).
  This shows the flow; it does not prove the card network declined it.
- No "close card" button: the API has no close endpoint.
