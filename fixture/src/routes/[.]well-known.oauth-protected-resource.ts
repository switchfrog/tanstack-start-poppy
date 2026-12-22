import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/.well-known/oauth-protected-resource")({
  server: { handlers: { GET: () => Response.json({ owner: "app" }) } },
});
