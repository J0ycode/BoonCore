import { config } from "dotenv";
import { defineConfig } from "vitest/config";

const { parsed } = config({ path: "../../.env", quiet: true });

export default defineConfig({
  test: { env: parsed ?? {} },
});
