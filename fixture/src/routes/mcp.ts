import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/mcp")({
  server: { handlers: { POST: () => new Response("app MCP") } },
});
