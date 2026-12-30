# SubGuard

One virtual card per subscription. Freeze the card and the next charge is declined.
Free-trial cards freeze themselves after the first charge.
Built on the Vibed Cards API. **Sandbox only: no real money.**

## Demo

**Live:** https://subguard-t6fe.onrender.com/ (browser demo with made-up data, no login; the first load may take a minute)

The recording below uses Vibed's sandbox: a free-trial card is created, approves one charge,
freezes, declines the next, then gets a simulated USDC top-up.

![SubGuard demo](demo.gif)

## Pay with Solana

Each card has a **Pay with Solana** button. It creates a Vibed USDC checkout to top up that card.
In the sandbox, **Simulate payment** completes it without real funds. The sandbox did not give a
checkout link in our test.

## Run it

    pip install -r backend/requirements.txt
    cp backend/.env.example backend/.env    # then fill it in
    cd backend && uvicorn main:app

Open http://127.0.0.1:8000 for the demo, or http://127.0.0.1:8000/?live to enter your access code.

## Put it online (Render web service)

- Build command: `pip install -r backend/requirements.txt`
- Start command: `uvicorn main:app --app-dir backend --host 0.0.0.0 --port $PORT`
- Environment variables: `VIBED_API_KEY`, `APP_ACCESS_TOKEN`, `VIBED_WEBHOOK_SECRET`
- Webhook URL (optional) in the Vibed dashboard: `https://YOUR-APP/webhooks/vibed`

## Limits

- One shared access code, no user accounts.
- Auto-freeze runs after the first charge, so it cannot stop that first one. Outside the sandbox
  test button it needs the webhook set up.
- Test charges are always sent as "approved". In our test on 30 Dec 2026, Vibed's sandbox
  still declined the charge on a frozen card. This has not been tried with real money.
- No "close card" button: the API has no close endpoint.
