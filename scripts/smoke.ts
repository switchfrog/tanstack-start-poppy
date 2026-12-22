import { poppy, type PoppyOptions } from "tanstack-start-poppy";

const config = {
  organization: { name: "Shop", domain: "shop.example", logo_uri: undefined },
  hosts: undefined,
  extensions: { "shop.example/gift": [{ version: "1", endpoint: undefined }] },
} satisfies PoppyOptions;
const response = poppy(config)({
  request: new Request("https://shop.example/.well-known/poppy.json"),
  next: () => {
    throw new Error("Unexpected fallthrough");
  },
});
if (response.status !== 200 || (await response.json()).organization.name !== "Shop")
  throw new Error("Invalid discovery");
