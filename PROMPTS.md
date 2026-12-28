# Prompt history

Prompts given to the AI coding assistant (Kiro) while building this project, in order.
Assistant replies are summarized, not copied in full.

## 1. Assignment brief
> I am doing an assignment for a job application for cloudflare
>
> We plan to fast track candidates who complete an assignment to build a type of AI-powered application on Cloudflare. An AI-powered application should include: LLM (recommend Llama 3.3 on Workers AI), Workflow / coordination (Workflows, Workers or Durable Objects), User input via chat or voice (Pages or Realtime), Memory or state. AI-assisted coding is encouraged, but you have to submit prompt history.

Outcome: assistant inspected the empty workspace and proposed an architecture.

## 2. Choosing an idea
> I need app ideas. I also need you to go slow, as I have to understand every detail and decision.

Outcome: five ideas proposed. Selected idea 4, a support triage agent.

## 3. Estimate and scope
> how long would it take for us to implement solution 4. ?
> can we do this project (idea 4 Support triage agent), but in a more simplified way? I didn't want it to take that much of my time.
> will it still be a good project for these requirements?

Outcome: simplified scope agreed. FAQ in the prompt instead of Vectorize; Durable Object memory; one Workflow with an approval pause.

## 4. Setup
> yes, you can start with step 1. Also, deploy in Pages, as recommended
> go with nvm

Outcome: architecture split into a Worker (API, Durable Object, Workflow) and a Pages frontend. Node 22 installed through nvm.

## 5. Git
> did I do it? (pasted a failed Cloudflare build log)
> why would git integration be a problem?
> lets do a first commit and git integration

Outcome: failure traced to an empty GitHub repository. First commit and push prepared.

## 6. Cloudflare login and cost check
> lets do 1c
> is there any danger that I'll have to pay anything for this project to work? or is all the tooling free?

Outcome: `wrangler login` run (OAuth in browser). Current pricing docs checked: Workers AI, Durable Objects (SQLite) and Workflows all have free tiers sufficient for this project. Workers AI's 10,000 Neurons/day is the only limit likely to be reached (about 120 chat turns/day).

## 7. Agent setup
> I have clicked allow
> Fetch and execute the appropriate instructions to set me up for Cloudflare from https://developers.cloudflare.com/agent-setup/prompt.md

Outcome: Cloudflare skills installed globally (`npx skills add cloudflare/skills`) and the Cloudflare MCP server added to `~/.kiro/settings/mcp.json`. The optional `cf` CLI was skipped.

## 8. First deploy and subdomain
> okay, shall we move onto the next step?
> yes, go ahead
> I want to change the barbara-a-ramalho33 name. Where do I rename it?
> changed to barb33.workers.dev

Outcome: hello-world Worker scaffolded in `worker/` (Wrangler, TypeScript), tested locally and deployed. The `workers.dev` subdomain was renamed to avoid exposing part of an email address.

## 9. Step 2: chat with Llama 3.3
> do the commit first, then continue

Outcome: `POST /chat` calls Llama 3.3 70B through the Workers AI binding. A 10-entry FAQ for a fictional product (NoteNest) is placed in the system prompt. Input validation and a 503 on model failure. Tested locally: in-FAQ question answered, out-of-FAQ question declined, empty input rejected.

## 10. Step 3: Durable Object memory
> yes (commit step 2 and continue to step 3)

Outcome: `ChatSession` Durable Object (SQLite-backed), one per customer ID, stores the conversation. Last 20 messages are sent to the model, at most 200 are stored. Messages are saved only after a successful model call. Added `GET/DELETE /history`. Tested locally: follow-up question uses memory, a second customer is isolated, reset works, invalid ID rejected.

## 11. Step 4: escalation Workflow
> lets go ahead

Outcome: the assistant writes an `[ESCALATE]` marker when a human should take over (marker is stripped before the customer sees it). A Cloudflare Workflow then runs: summarize the conversation with Llama (retries, with a fallback), save the summary, wait up to 24 hours for an `approval` event, record the decision. Ticket state lives in the customer's Durable Object. Admin endpoints (list tickets, approve or reject) require a bearer `ADMIN_TOKEN` and refuse everything if it is unset. Tested locally end to end: normal question gives no ticket, billing complaint opens a ticket, summary appears, approval without or with a wrong token gets 401, a valid approval gives status `escalated`, a second approval gets 409.

## 12. Steps 5a-5d
> yes, do 5a, 5b, 5c and 5d
> Commit first, so that I can then see the changes.
> In the end tell me how to test/run it

Outcome: see the commits that follow: chat page and CORS (5a), abuse protection (5b), deploy (5c), README (5d).

Deploy notes (5c): Worker at https://support-triage-worker.barb33.workers.dev, page at https://notenest-support.pages.dev (Pages direct upload). Production `ADMIN_TOKEN` set as a Worker secret and stored outside the repo. Live smoke test passed: chat, CORS, escalation, approval.

## 13. Summary quality fix
> yes, do the fix

Outcome: the handoff summary prompt now asks for Issue, Context, Already told and Next step, and to ignore unrelated answered topics. Tested locally with a conversation that had unrelated questions before a billing complaint: the summary named only the billing issue.
