import { DurableObject } from "cloudflare:workers";
import { FAQ } from "./faq";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
// Only this many recent messages are sent to the model. The database keeps more.
const CONTEXT_MESSAGES = 20;
// Hard cap on stored messages per customer, so storage cannot grow without bound.
const MAX_STORED_MESSAGES = 200;

const SYSTEM_PROMPT = `You are the customer support assistant for NoteNest, a note-taking app.
Answer using only the FAQ below. Be concise and friendly.
If the FAQ does not contain the answer, say you are not sure and do not guess.
Never invent features, prices or policies.

FAQ:
${FAQ}`;

export type StoredMessage = { role: "user" | "assistant"; content: string };

// One instance of this class exists per customer. Its SQLite database is the conversation memory.
export class ChatSession extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Runs before any request is handled, so the table always exists.
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )`);
    });
  }

  // Returns the most recent `limit` messages, oldest first.
  getHistory(limit = MAX_STORED_MESSAGES): StoredMessage[] {
    return this.ctx.storage.sql
      .exec<StoredMessage>(
        `SELECT role, content FROM (
           SELECT id, role, content FROM messages ORDER BY id DESC LIMIT ?
         ) ORDER BY id ASC`,
        limit,
      )
      .toArray();
  }

  async chat(message: string): Promise<string> {
    const history = this.getHistory(CONTEXT_MESSAGES);

    const result = (await this.env.AI.run(MODEL, {
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        ...history,
        { role: "user", content: message },
      ],
      max_tokens: 400,
    })) as { response?: string };
    const reply = result.response ?? "";

    // Save both sides only after the model succeeded.
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec("INSERT INTO messages (role, content, created_at) VALUES ('user', ?, ?)", message, now);
    sql.exec("INSERT INTO messages (role, content, created_at) VALUES ('assistant', ?, ?)", reply, now);
    sql.exec(
      "DELETE FROM messages WHERE id <= (SELECT MAX(id) FROM messages) - ?",
      MAX_STORED_MESSAGES,
    );
    return reply;
  }

  reset(): void {
    this.ctx.storage.sql.exec("DELETE FROM messages");
  }
}
