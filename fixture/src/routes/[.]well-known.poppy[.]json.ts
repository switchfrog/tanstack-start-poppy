import { createFileRoute } from "@tanstack/react-router";
import { poppyRoute } from "tanstack-start-poppy";

export const Route = createFileRoute("/.well-known/poppy.json")({
  server: {
    handlers: {
      ANY: poppyRoute({
        organization: { name: "Store", domain: "example.test" },
        basepath: "/shop",
      }),
    },
  },
});
