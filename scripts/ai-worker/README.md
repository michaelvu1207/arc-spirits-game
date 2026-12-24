# Arc Spirits live opponents

The main web game at https://arc-spirits-spectate.vercel.app/game uses one
Claude Opus 5.6 seat per opponent. Solo seats three; heads-up seats one.
Custom Lobby can add or remove them. The model and the stored profile
(`ai:opus`) are pinned by `src/lib/play/bots/liveModel.mjs`. Existing active
bot memberships, including older profiles, are also serviced by this worker.
The service never selects an AI seat by its display name.

Run one instance per environment on Node 22 or newer:

    node scripts/ai-worker/worker.mjs

The server and worker need the same `ARC_AI_WORKER_KEY`, supplied by their
secret stores. The production launch service on the laptop already handles
this. Keep keys out of the browser and never put the production key in a local
test stack. To run a separate development worker, use its own key and set
`ARC_SITE_URL` to the local server origin. The public landing page is not the game.

The default worker uses the local model proxy on port 8317 and obtains its
credential from `ccc proxy key`. `ARC_AI_GATEWAY_URL` and
`ARC_AI_PROXY_KEY_COMMAND` change this connection. `ARC_AI_EFFORT` defaults
to medium. A compatible direct gateway can use `ARC_AI_PROXY=0` with
`ARC_AI_GATEWAY_TOKEN_FILE`. It must report the exact requested model.
The worker rejects missing or mismatched model identities, including Opus 5.5.
An old browser preference or model environment override cannot downgrade a seat.

Authenticated polling of `/api/ai/pending` returns the current legal decisions.
There is one stable model session per room and seat. A single legal action
requires no inference. For actual choices the answer must be an offered action;
bad output gets one repair attempt. On failure, retry with backoff. The server
revalidates each decision and commits it through `/api/ai/act` with a revision
fence. The host cannot drive opponents by polling. No neural or random policy
takes over if a worker is offline; the game's ordinary phase deadlines still
apply. Without the worker key, new AI games return an availability error and
human lobbies remain available.

When troubleshooting, check the worker process, pending endpoint status, proxy
availability and the model-confirmed commit lines. Logs identify a room by a
short digest and a seat by color; do not log keys, prompts or raw responses.
