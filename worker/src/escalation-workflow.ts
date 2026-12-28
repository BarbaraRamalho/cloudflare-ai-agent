import { WorkflowEntrypoint, WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { MODEL, type StoredMessage } from "./chat-session";

export type EscalationParams = {
  ticketId: string;
  customerId: string;
  transcript: StoredMessage[];
};

export type ApprovalPayload = { decision: "approve" | "reject" };

const SUMMARY_PROMPT = `You write handoff notes for human support agents.
Write at most 4 short lines, in this order:
Issue: the customer's current unresolved problem, which is why a human is needed.
Context: only facts from the conversation that the agent needs for this issue (plan, dates, amounts).
Already told: what the assistant already said about this issue.
Next step: what the agent should do.
Ignore topics that were already answered and are unrelated to the unresolved issue.
Do not invent details. No greetings.`;

// Runs once per escalation. Each step.do() result is saved, so a crash or restart
// resumes after the last finished step instead of starting over.
export class EscalationWorkflow extends WorkflowEntrypoint<Env, EscalationParams> {
  async run(event: WorkflowEvent<EscalationParams>, step: WorkflowStep) {
    const { ticketId, customerId, transcript } = event.payload;
    const session = () => this.env.CHAT_SESSION.get(this.env.CHAT_SESSION.idFromName(customerId));

    // Step 1: ask the model for a handoff summary. Retried on failure.
    const summary = await step.do(
      "summarize conversation",
      { retries: { limit: 2, delay: "5 seconds", backoff: "exponential" }, timeout: "1 minute" },
      async () => {
        const text = transcript.map((m) => `${m.role === "user" ? "Customer" : "Assistant"}: ${m.content}`).join("\n");
        const result = (await this.env.AI.run(MODEL, {
          messages: [
            { role: "system", content: SUMMARY_PROMPT },
            { role: "user", content: text },
          ],
          max_tokens: 300,
        })) as { response?: string };
        if (!result.response) throw new Error("empty summary");
        return result.response.trim();
      },
    ).catch(() => {
      // If the model keeps failing, still hand the case to a human.
      const lastCustomerMessage = [...transcript].reverse().find((m) => m.role === "user")?.content ?? "";
      return `Summary unavailable. Last customer message: ${lastCustomerMessage}`;
    });

    // Step 2: publish the summary so the human can see it.
    await step.do("record summary", async () => {
      await session().setTicketState(ticketId, "awaiting_approval", summary);
    });

    // Step 3: pause until a human sends an "approval" event. No compute is used while waiting.
    let decision: "approve" | "reject" | "expired";
    try {
      const approval = await step.waitForEvent<ApprovalPayload>("wait for human approval", {
        type: "approval",
        timeout: "24 hours",
      });
      decision = approval.payload.decision === "approve" ? "approve" : "reject";
    } catch {
      // Timed out with no answer.
      decision = "expired";
    }

    // Step 4: record the outcome.
    const finalStatus = decision === "approve" ? "escalated" : decision === "reject" ? "rejected" : "expired";
    await step.do("record decision", async () => {
      await session().setTicketState(ticketId, finalStatus);
    });

    return { ticketId, status: finalStatus };
  }
}
