import { spawn } from "node:child_process";

// Keep the same test environment on Windows, macOS and Linux.
const requestedFiles = process.argv.slice(2);
const testFiles = requestedFiles.length ? requestedFiles : ["tests/*.test.ts", "tests/*.test.tsx"];
const child = spawn(process.execPath, [
  "--import", "./scripts/register-test-assets.mjs", "--import", "tsx", "--test", ...testFiles,
], {
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "test" },
});
child.on("error", (error) => { console.error(error); process.exitCode = 1; });
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
