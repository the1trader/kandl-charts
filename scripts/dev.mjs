import { spawn } from "node:child_process";

const procs = [
  spawn("npm", ["--prefix", "apps/hub", "run", "dev"], { stdio: "inherit" }),
  spawn("npm", ["--prefix", "apps/web", "run", "dev"], { stdio: "inherit" }),
];

function shutdown() {
  for (const p of procs) {
    if (!p.killed) p.kill("SIGTERM");
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

for (const p of procs) {
  p.on("exit", (code) => {
    if (code && code !== 0) shutdown();
  });
}
