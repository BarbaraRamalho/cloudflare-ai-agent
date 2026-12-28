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
