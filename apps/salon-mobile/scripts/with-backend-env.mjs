#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const mode = process.argv[2];
const separator = process.argv.indexOf("--");
const command = separator === -1 ? [] : process.argv.slice(separator + 1);

if ((mode !== "live" && mode !== "local") || command.length === 0) {
  console.error("Usage: node scripts/with-backend-env.mjs <live|local> -- <command>");
  process.exit(1);
}

function loadEnvFile(file, { required }) {
  if (!existsSync(file)) {
    if (!required) return;
    console.error(`Missing ${file}`);
    process.exit(1);
  }

  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

// Hosted builds (Vercel, EAS) have no .env file and get their variables from
// the platform, so only the local backend file is mandatory.
if (mode === "local") {
  loadEnvFile(resolve(".env.backend-local"), { required: true });
} else {
  loadEnvFile(resolve(".env"), { required: false });
}

const child = spawn(command[0], command.slice(1), {
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
