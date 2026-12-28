export default {
  async fetch(request: Request): Promise<Response> {
    return new Response("Hello from the support triage worker!");
  },
} satisfies ExportedHandler;
