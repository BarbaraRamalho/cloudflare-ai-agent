export { ChatSession } from "./chat-session";
export { EscalationWorkflow } from "./escalation-workflow";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

// The customer ID is chosen by the browser and used as the Durable Object name.
// Restrict its shape so it cannot be abused as an arbitrary string.
const CUSTOMER_ID = /^[A-Za-z0-9_-]{8,64}$/;
const TICKET_ID = /^[0-9a-f-]{36}$/;

function getSession(env: Env, customerId: unknown) {
  if (typeof customerId !== "string" || !CUSTOMER_ID.test(customerId)) return null;
  return env.CHAT_SESSION.get(env.CHAT_SESSION.idFromName(customerId));
}

// Admin endpoints need "Authorization: Bearer <ADMIN_TOKEN>". If the secret is not set, nothing is allowed.
// Both values are hashed first so the comparison takes constant time and works for any length.
async function isAdmin(request: Request, env: Env): Promise<boolean> {
  if (!env.ADMIN_TOKEN) return false;
  const enc = new TextEncoder();
  const given = enc.encode(request.headers.get("Authorization") ?? "");
  const expected = enc.encode(`Bearer ${env.ADMIN_TOKEN}`);
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", given), crypto.subtle.digest("SHA-256", expected)]);
  // Compare every byte (no early exit) so timing does not reveal how much matched.
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// CORS: the browser only lets the Pages site call this Worker if the response names that origin.
// Allowed origins come from the ALLOWED_ORIGINS variable (comma-separated), never "*".
function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim());
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

async function handleAdmin(request: Request, env: Env, path: string): Promise<Response> {
  if (!(await isAdmin(request, env))) return json({ error: "Unauthorized." }, 401);

  // GET /admin/customers/:customerId/tickets
  const list = path.match(/^\/admin\/customers\/([^/]+)\/tickets$/);
  if (list && request.method === "GET") {
    const session = getSession(env, list[1]);
    if (!session) return json({ error: "Invalid customer ID." }, 400);
    return json({ tickets: await session.getTickets() });
  }

  // POST /admin/customers/:customerId/tickets/:ticketId/decision  { "decision": "approve" | "reject" }
  const decide = path.match(/^\/admin\/customers\/([^/]+)\/tickets\/([^/]+)\/decision$/);
  if (decide && request.method === "POST") {
    const session = getSession(env, decide[1]);
    if (!session || !TICKET_ID.test(decide[2])) return json({ error: "Invalid customer or ticket ID." }, 400);
    let body: { decision?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: "Body must be valid JSON." }, 400);
    }
    if (body.decision !== "approve" && body.decision !== "reject") {
      return json({ error: "'decision' must be 'approve' or 'reject'." }, 400);
    }
    const ticket = await session.getTicket(decide[2]);
    if (!ticket) return json({ error: "Ticket not found." }, 404);
    if (ticket.status !== "awaiting_approval") {
      return json({ error: `Ticket is '${ticket.status}', not awaiting approval.` }, 409);
    }
    const instance = await env.ESCALATION.get(decide[2]);
    await instance.sendEvent({ type: "approval", payload: { decision: body.decision } });
    return json({ ok: true, decision: body.decision });
  }

  return json({ error: "Not found." }, 404);
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname.startsWith("/admin/")) return handleAdmin(request, env, url.pathname);

  if (url.pathname === "/chat" && request.method === "POST") {
    // Per-IP limit, checked before doing any work. Approximate and per Cloudflare location.
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const { success } = await env.CHAT_LIMITER.limit({ key: ip });
    if (!success) return json({ error: "Too many requests. Please wait a minute and try again." }, 429);

    let body: { customerId?: unknown; message?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: "Body must be valid JSON." }, 400);
    }
    const session = getSession(env, body.customerId);
    if (!session) return json({ error: "'customerId' must be 8-64 characters: letters, digits, - or _." }, 400);
    const { message } = body;
    if (typeof message !== "string" || message.trim() === "" || message.length > 2000) {
      return json({ error: "'message' must be a non-empty string of at most 2000 characters." }, 400);
    }

    try {
      const result = await session.chat(body.customerId as string, message);
      if (result.rateLimited) {
        return json({ error: "You have reached the hourly message limit. Please try again later." }, 429);
      }
      return json({ reply: result.reply, ticket: result.ticket });
    } catch (err) {
      console.error("chat failed", err);
      return json({ error: "The assistant is unavailable right now. Please try again later." }, 503);
    }
  }

  if (url.pathname === "/history" && (request.method === "GET" || request.method === "DELETE")) {
    const session = getSession(env, url.searchParams.get("customerId"));
    if (!session) return json({ error: "Missing or invalid 'customerId'." }, 400);
    if (request.method === "DELETE") {
      await session.reset();
      return json({ ok: true });
    }
    return json({ messages: await session.getHistory(), tickets: await session.getTickets() });
  }

  return new Response("Support triage worker. POST /chat to talk to the assistant.");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(request, env);
    // Preflight: the browser asks permission before sending a POST with a JSON body.
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const response = await route(request, env);
    const withCors = new Response(response.body, response);
    for (const [name, value] of Object.entries(cors)) withCors.headers.set(name, value);
    return withCors;
  },
} satisfies ExportedHandler<Env>;
