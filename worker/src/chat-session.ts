import { DurableObject } from "cloudflare:workers";
import { FAQ } from "./faq";

export const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
// Only this many recent messages are sent to the model. The database keeps more.
const CONTEXT_MESSAGES = 20;
// Hard cap on stored messages per customer, so storage cannot grow without bound.
const MAX_STORED_MESSAGES = 200;
// Each customer may send this many messages per hour. Cleared only by time, not by "New conversation".
const MAX_MESSAGES_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;
// The model puts this marker in its reply when a human should take over.
// It is removed before the customer sees the reply.
const ESCALATE_MARKER = "[ESCALATE]";
const DEFAULT_HANDOFF_REPLY = "I'm passing this to a human support agent who will review your case.";

const SYSTEM_PROMPT = `You are the customer support assistant for NoteNest, a note-taking app.
Answer using only the FAQ below. Be concise and friendly.
If the FAQ does not contain the answer, say you are not sure and do not guess.
Never invent features, prices or policies.

Escalation: include the exact marker ${ESCALATE_MARKER} at the very start of your reply when a human must take over. Do this when:
- the customer asks to talk to a human, or
- the issue needs an action you cannot perform (for example a refund outside the 14-day policy, a billing dispute, or lost data), or
- the customer is clearly frustrated or says your answers did not help.
After the marker, write a short message telling the customer a human agent will review the case.
Do not use the marker for questions the FAQ answers, or for simple questions the FAQ does not cover.

FAQ:
${FAQ}`;

export type StoredMessage = { role: "user" | "assistant"; content: string };

export type TicketStatus = "summarizing" | "awaiting_approval" | "escalated" | "rejected" | "expired" | "failed";
export type ChatResult = { rateLimited: true } | { rateLimited: false; reply: string; ticket: Ticket | null };

export type Ticket = {
  id: string;
  status: TicketStatus;
  summary: string | null;
  created_at: number;
  updated_at: number;
};

// One instance of this class exists per customer. Its SQLite database is the conversation memory.
export class ChatSession extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Runs before any request is handled, so the tables always exist.
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )`);
      ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS usage (ts INTEGER NOT NULL)");
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS tickets (
          id TEXT PRIMARY KEY,
          status TEXT NOT NULL,
          summary TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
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

  getTickets(): Ticket[] {
    return this.ctx.storage.sql.exec<Ticket>("SELECT * FROM tickets ORDER BY created_at DESC LIMIT 20").toArray();
  }

  getTicket(id: string): Ticket | null {
    return this.ctx.storage.sql.exec<Ticket>("SELECT * FROM tickets WHERE id = ?", id).toArray()[0] ?? null;
  }

  private getOpenTicket(): Ticket | null {
    return (
      this.ctx.storage.sql
        .exec<Ticket>("SELECT * FROM tickets WHERE status IN ('summarizing', 'awaiting_approval') LIMIT 1")
        .toArray()[0] ?? null
    );
  }

  // Called by the escalation Workflow to report progress.
  setTicketState(id: string, status: TicketStatus, summary?: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE tickets SET status = ?, summary = COALESCE(?, summary), updated_at = ? WHERE id = ?",
      status,
      summary ?? null,
      Date.now(),
      id,
    );
  }

  // Records one message and reports whether the customer is still under the hourly limit.
  private allowMessage(): boolean {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec("DELETE FROM usage WHERE ts < ?", now - HOUR_MS);
    const { n } = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM usage").one();
    if (n >= MAX_MESSAGES_PER_HOUR) return false;
    sql.exec("INSERT INTO usage (ts) VALUES (?)", now);
    return true;
  }

  async chat(customerId: string, message: string): Promise<ChatResult> {
    if (!this.allowMessage()) return { rateLimited: true };
    const history = this.getHistory(CONTEXT_MESSAGES);

    const result = (await this.env.AI.run(MODEL, {
      messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history, { role: "user", content: message }],
      max_tokens: 400,
    })) as { response?: string };
    const raw = result.response ?? "";

    const wantsEscalation = raw.includes(ESCALATE_MARKER);
    let reply = raw.replaceAll(ESCALATE_MARKER, "").trim();
    if (wantsEscalation && !reply) reply = DEFAULT_HANDOFF_REPLY;

    // Only one open ticket at a time per customer.
    let ticket = this.getOpenTicket();
    if (wantsEscalation && !ticket) {
      const transcript: StoredMessage[] = [
        ...history,
        { role: "user", content: message },
        { role: "assistant", content: reply },
      ];
      ticket = await this.startEscalation(customerId, transcript);
      if (!ticket) {
        reply += "\n\n(I could not open a support ticket just now. Please try again in a few minutes.)";
      }
    }

    // Save both sides only after the model succeeded.
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec("INSERT INTO messages (role, content, created_at) VALUES ('user', ?, ?)", message, now);
    sql.exec("INSERT INTO messages (role, content, created_at) VALUES ('assistant', ?, ?)", reply, now);
    sql.exec("DELETE FROM messages WHERE id <= (SELECT MAX(id) FROM messages) - ?", MAX_STORED_MESSAGES);
    return { rateLimited: false, reply, ticket };
  }

  // Inserts the ticket row first, then starts the Workflow with the same ID.
  private async startEscalation(customerId: string, transcript: StoredMessage[]): Promise<Ticket | null> {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "INSERT INTO tickets (id, status, summary, created_at, updated_at) VALUES (?, 'summarizing', NULL, ?, ?)",
      id,
      now,
      now,
    );
    try {
      await this.env.ESCALATION.create({ id, params: { ticketId: id, customerId, transcript } });
    } catch (err) {
      console.error("could not start escalation workflow", err);
      this.setTicketState(id, "failed");
      return null;
    }
    return this.getTicket(id);
  }

  reset(): void {
    this.ctx.storage.sql.exec("DELETE FROM messages");
    this.ctx.storage.sql.exec("DELETE FROM tickets");
  }
}
