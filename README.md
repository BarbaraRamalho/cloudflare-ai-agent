# NoteNest Support Triage Agent

A customer-support chat agent built entirely on Cloudflare. It answers questions about a fictional note-taking app (NoteNest) from a small FAQ, remembers each customer's conversation, and hands the case to a human when it cannot resolve it. The handoff is a Cloudflare Workflow that pauses until a human approves.

- Chat page: https://notenest-support.pages.dev
- API (Worker): https://support-triage-worker.barb33.workers.dev

## How it meets the assignment

| Requirement | Implementation |
| --- | --- |
| LLM | Llama 3.3 70B (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) on Workers AI |
| Workflow / coordination | Cloudflare Workflows (`EscalationWorkflow`) for the human-approval handoff. A Worker routes requests, and a Durable Object coordinates each conversation. |
| User input | Chat page on Cloudflare Pages (`web/index.html`) |
| Memory / state | One SQLite-backed Durable Object per customer (`ChatSession`) stores messages and tickets |

## Architecture

```mermaid
flowchart LR
  B["Browser: chat page on Pages"] -->|"POST /chat, GET /history"| W[Worker]
  W -->|"per-IP limit"| RL[Rate Limiting binding]
  W -->|"RPC, one object per customerId"| DO[("ChatSession Durable Object (SQLite)")]
  DO -->|"AI.run"| LLM["Workers AI: Llama 3.3 70B"]
  DO -->|"create instance"| WF[EscalationWorkflow]
  WF -->|"AI.run: summary"| LLM
  WF -->|"setTicketState (RPC)"| DO
  H["Human agent: curl + ADMIN_TOKEN"] -->|"POST /admin/.../decision"| W
  W -->|"sendEvent: approval"| WF
```

### Request flow

1. The browser creates a random customer ID (kept in `localStorage`) and calls `POST /chat`.
2. The Worker checks the per-IP rate limit and validates input, then calls the customer's Durable Object.
3. The Durable Object checks the hourly per-customer limit, loads the last 20 messages, and calls Llama 3.3 with the FAQ in the system prompt.
4. If the model starts its reply with the marker `[ESCALATE]`, the marker is removed and the Durable Object opens a ticket and starts the Workflow.
5. The Workflow runs four steps: summarize the conversation, save the summary to the ticket, wait up to 24 hours for an `approval` event, and record the outcome.
6. A human lists tickets and approves or rejects through the admin API. The chat page polls and shows the ticket status.

Ticket states: `summarizing`, `awaiting_approval`, `escalated`, `rejected`, `expired`, `failed`.

## Project layout

```
worker/                  Backend (deployed as a Worker)
  src/index.ts           Routing, CORS, rate limit, admin API
  src/chat-session.ts    Durable Object: memory, LLM call, tickets, hourly limit
  src/escalation-workflow.ts  Workflow: summarize, wait for approval, record outcome
  src/faq.ts             Knowledge base (10 FAQ entries)
  wrangler.jsonc         Bindings: AI, Durable Object, Workflow, rate limiter, vars
web/index.html           Chat page (no framework, no build step)
PROMPTS.md               Prompt history for the AI-assisted development
```

## Run locally

Requires Node 20 or later and a Cloudflare account (the AI binding calls the real model, even locally).

```bash
cd worker
npm install
cp .dev.vars.example .dev.vars     # then set ADMIN_TOKEN, e.g. openssl rand -hex 24
npx wrangler login
npm run dev                        # Worker on http://localhost:8787
```

In a second terminal:

```bash
python3 -m http.server 8788 --directory web    # chat page on http://localhost:8788
```

Open http://localhost:8788. Local runs use up your daily Workers AI allowance (about 80 Neurons per chat turn).

### Try the escalation

1. In the chat page, send: `I was charged twice and I need a human agent.`
2. A ticket banner appears. After a few seconds it reads "Waiting for a human agent".
3. Approve it as the human (the customer ID is in the browser: DevTools, Application, Local Storage):

```bash
TOKEN=...                      # your ADMIN_TOKEN
BASE=http://localhost:8787/admin/customers/<customerId>/tickets
curl -H "Authorization: Bearer $TOKEN" $BASE                       # list tickets with summaries
curl -X POST $BASE/<ticketId>/decision -H "Authorization: Bearer $TOKEN" \
     -H 'content-type: application/json' -d '{"decision":"approve"}'   # or "reject"
```

The banner changes to "A human agent has taken over your case".

## Deploy

```bash
cd worker
npx wrangler deploy                                    # Worker, Durable Object, Workflow
openssl rand -hex 24 | npx wrangler secret put ADMIN_TOKEN   # keep a copy of the token somewhere safe
npx wrangler pages project create notenest-support --production-branch main   # once
npm run deploy:web                                     # chat page to Pages
```

`ALLOWED_ORIGINS` in `wrangler.jsonc` must contain the Pages URL, or browsers will block the calls. `API_BASE` in `web/index.html` must point at the Worker URL.

## Design decisions

- **Worker and Pages are separate.** Pages cannot host Durable Objects or Workflows, so those live in a Worker and the page calls it over HTTPS with an explicit CORS allow-list. Cloudflare's current docs recommend Workers with static assets for new projects. This project uses Pages as requested in the assignment.
- **FAQ in the system prompt instead of vector search.** Ten entries cost about 1,000 tokens per request. Retrieval (Vectorize) would add setup and failure modes without helping at this size.
- **One Durable Object per customer.** Requests for one customer are handled by one object, and its SQLite storage is the memory. The Free plan only supports SQLite-backed objects, which is also Cloudflare's recommended backend.
- **Messages are saved only after the model answers.** A failed model call leaves no question without a reply in the history.
- **Escalation by marker.** The model writes `[ESCALATE]` when a human should take over. One model call, simple parsing, and the marker is stripped before the customer sees it. Tool calling would be cleaner but adds more cases to handle.
- **The Workflow reports back through the Durable Object.** The ticket is stored next to the conversation, so the chat page needs only one endpoint to show it.
- **Resilient Workflow.** The summary step retries and falls back to a plain excerpt if the model keeps failing. A timed-out wait ends as `expired` instead of failing the run.
- **Admin endpoints fail closed.** They need a bearer token, compared in constant time. If the secret is not set, every admin request is refused.
- **Two rate limits.** 10 requests per minute per IP (Rate Limiting binding) and 30 messages per hour per customer (counted in the Durable Object, and not cleared by "New conversation").
- **The page uses `textContent`, never `innerHTML`,** so model output cannot inject markup.

## Known limitations

- **No customer login.** The random customer ID works like a password: anyone who has it can read that conversation. A real product would add authentication.
- **Admin lookup needs the customer ID.** Tickets live in per-customer objects with no global index. A production version would add one (for example a D1 table) and a small admin page.
- **Rate limits are approximate, and there is no global spend cap.** The IP limit is per Cloudflare location. When the Workers AI free allowance (10,000 Neurons per day) is used up, chat returns a "temporarily unavailable" message until 00:00 UTC.
- **Escalation depends on the model following the prompt.** It can miss a case or trigger early. Handoff summaries sometimes include unrelated earlier turns.
- **No streaming.** Replies appear when complete.
- **Deployed with Pages direct upload, not Git integration.** A Pages project created this way cannot be switched to Git later. Preview deployments are not in the CORS allow-list.
- **No automated tests.** Behavior was checked by hand with curl against local and deployed instances.

## Cost

Everything runs on the Workers Free plan. Workers AI allows 10,000 Neurons per day, which is roughly 120 chat turns with this FAQ. Durable Objects, Workflows, the rate limiter and Pages stay far below their free limits. Exceeding a free limit causes errors, not charges.

## AI-assisted development

This project was built with an AI coding assistant (Kiro). The prompts are recorded in [PROMPTS.md](PROMPTS.md).
