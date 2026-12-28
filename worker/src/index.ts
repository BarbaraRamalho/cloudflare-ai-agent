export { ChatSession } from "./chat-session";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

// The customer ID is chosen by the browser and used as the Durable Object name.
// Restrict its shape so it cannot be abused as an arbitrary string.
const CUSTOMER_ID = /^[A-Za-z0-9_-]{8,64}$/;

function getSession(env: Env, customerId: unknown) {
  if (typeof customerId !== "string" || !CUSTOMER_ID.test(customerId)) return null;
  return env.CHAT_SESSION.get(env.CHAT_SESSION.idFromName(customerId));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/chat" && request.method === "POST") {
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
        return json({ reply: await session.chat(message) });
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
      return json({ messages: await session.getHistory() });
    }

    return new Response("Support triage worker. POST /chat to talk to the assistant.");
  },
} satisfies ExportedHandler<Env>;
