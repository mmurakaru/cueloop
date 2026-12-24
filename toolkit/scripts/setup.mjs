import * as v from "valibot";
import { selection, modelList } from "../examples/board/setup-contract.js";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const commandPath = fileURLToPath(
  new URL("../node_modules/@90percent/kundi/kundi.mjs", import.meta.url),
);

function command(parameters, signal, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [commandPath, ...parameters], {
      signal,
      timeout: 240000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const models = [];

    createInterface({ input: child.stdout }).on("line", (line) => models.push(line));
    createInterface({ input: child.stderr }).on("line", onLine);
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0 ? resolve(models) : reject(new Error("Kundi failed")),
    );
  });
}

function browser(link) {
  const child = spawn(process.platform === "darwin" ? "open" : "xdg-open", [link], {
    stdio: "ignore",
  });
  const fallback = () =>
    console.log("Open this private, single-use link within five minutes:\n" + link);

  child.once("error", fallback);
  child.once("exit", (code) => {
    if (code !== 0) fallback();
  });
}

export async function setup(directory, ownerToken, run = command, launch = browser) {
  const file = join(directory, "provider.json");
  let selected;

  try {
    selected = v.parse(selection, JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let origin, ticket, expires, active;
  let status = { state: "idle", ...selected };

  function cancel() {
    active?.abort();
    active = undefined;
    status = { state: "idle", ...selected };
  }

  function sameOrigin(headers) {
    return origin && headers.origin === origin && headers.host === new URL(origin).host;
  }

  async function login(provider) {
    const controller = new AbortController();

    active = controller;
    const { signal } = controller;

    status = { state: "pending", provider };
    try {
      await run(["login", provider], signal, (line) => {
        if (signal.aborted) return;

        // Never forward raw CLI output, account details or tokens to the page.
        if (provider === "openai" && /^https:\/\/auth\.openai\.com\/\S+$/.test(line))
          status.link = line;

        const device = /^Open (https:\/\/\S+) and confirm code ([\w-]+)\.$/.exec(line);

        if (provider === "xai" && device) {
          status.link = device[1];
          status.code = device[2];
        }
      });
      signal.throwIfAborted();
      status = { state: "checking", provider };
      const models = await run(["models", "--provider", provider], signal, () => {});

      signal.throwIfAborted();
      const available = v.parse(modelList, models);
      const model = (available.find((item) => item.preferred) ?? available[0]).name;

      const next = { provider, model };

      await writeFile(file + ".tmp", JSON.stringify(next), { mode: 0o600 });
      signal.throwIfAborted();
      await rename(file + ".tmp", file);
      selected = next;
      status = { state: "connected", ...next };
    } catch {
      if (!signal.aborted) status = { state: "error", provider };
    } finally {
      if (active === controller) active = undefined;
    }
  }

  return {
    get model() {
      return selected?.model;
    },
    cancel,
    open(url) {
      origin = url;
      ticket = randomBytes(32).toString("base64url");
      expires = Date.now() + 300000;
      launch(url + "/#setup=" + ticket);
    },
    handle(request, response) {
      response.setHeader("Cache-Control", "no-store");
      const reply = (code, body = {}) => {
        response.writeHead(code, { "Content-Type": "application/json" });
        response.end(JSON.stringify(body));
      };

      if (!sameOrigin(request.headers)) return reply(403);

      const action = request.headers["x-cueloop-setup"];

      if (
        action === "claim" &&
        ticket &&
        Date.now() < expires &&
        request.headers.authorization === "Bearer " + ticket
      ) {
        ticket = undefined;

        return reply(200, { token: ownerToken });
      }

      if (action === "mode") return reply(200, { connected: Boolean(selected) });

      if (request.headers.authorization !== "Bearer " + ownerToken) return reply(403);

      if (action === "retry" && !active) cancel();
      else if (action === "cancel" && status.state === "pending") cancel();
      else if (action === "openai" || action === "xai") {
        if (active || (selected && selected.provider !== action)) return reply(409);

        void login(action);
      } else if (action !== "status" && action !== "cancel") return reply(400);

      reply(200, status);
    },
  };
}
