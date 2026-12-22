import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  plugins: [tanstackStart({ router: { basepath: "/shop" } })],
  ssr: { noExternal: command === "build" ? true : undefined },
  environments: {
    ssr: {
      build: {
        rolldownOptions: { output: { codeSplitting: false } },
      },
    },
  },
}));
