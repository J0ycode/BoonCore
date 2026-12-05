import { config } from "dotenv";
import { defineConfig } from "vitest/config";

const { parsed } = config({ path: "../../.env", quiet: true });

export default defineConfig({
  // Existing suites sign in with the (switched-off) OTP flow and place orders before launch: both are enabled here.
  test: { env: { ...parsed, CUSTOMER_OTP_LOGIN: "true", LAUNCH_FORCE_OPEN: "true" } },
});
