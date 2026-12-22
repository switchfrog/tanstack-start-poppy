import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { poppy } from "tanstack-start-poppy";

const csrf = createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" });
const discovery = createMiddleware().server(
  poppy({
    organization: { name: "Example", domain: "example.test" },
    hosts: ["example.test", "www.example.test", "shop.example.test:8443", "port.example.test:80"],
    oauth: { issuer: "https://auth.example.test" },
  }),
);
export const startInstance = createStart(() => ({ requestMiddleware: [csrf, discovery] }));
