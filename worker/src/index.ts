import { FAQ } from "./faq";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const SYSTEM_PROMPT = `You are the customer support assistant for NoteNest, a note-taking app.
Answer using only the FAQ below. Be concise and friendly.
If the FAQ does not contain the answer, say you are not sure and do not guess.
Never invent features, prices or policies.

FAQ:
${FAQ}`;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/chat" && request.method === "POST") {
      let message: unknown;
      try {
        ({ message } = (await request.json()) as { message?: unknown });
      } catch {
        return json({ error: "Body must be valid JSON." }, 400);
      }
      if (typeof message !== "string" || message.trim() === "" || message.length > 2000) {
        return json({ error: "'message' must be a non-empty string of at most 2000 characters." }, 400);
      }

      try {
        const result = (await env.AI.run(MODEL, {
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: message },
          ],
          max_tokens: 400,
        })) as { response?: string };
        return json({ reply: result.response ?? "" });
      } catch (err) {
        console.error("Workers AI call failed", err);
        return json({ error: "The assistant is unavailable right now. Please try again later." }, 503);
      }
    }

    return new Response("Support triage worker. POST /chat to talk to the assistant.");
  },
} satisfies ExportedHandler<Env>;
