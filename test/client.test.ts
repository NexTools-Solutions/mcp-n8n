/** What is sent to n8n, and how many times: a repeated create or webhook is a second workflow, message or ticket. */

import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";

process.env.N8N_MAX_RETRIES = "1";
process.env.N8N_TIMEOUT = "1000";
const { n8nRequest, triggerWebhook, healthCheck } = await import("../src/n8n-client.js");

type Answer = { status: number; body?: string } | "hang" | "drop";
let fake: Server;
let cfg: { baseUrl: string; apiKey: string };
let seen: { line: string; headers: IncomingHttpHeaders }[] = [];
let answers: Answer[] = [];

before(async () => {
  fake = createServer((req, res) => {
    req.resume();
    seen.push({ line: `${req.method} ${req.url}`, headers: req.headers });
    const a = answers.shift() ?? { status: 200, body: "{}" };
    if (a === "hang") return;
    if (a === "drop") return void req.socket.destroy();
    res.writeHead(a.status);
    res.end(a.body ?? '{"message":"x"}');
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  cfg = { baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, apiKey: "secret-key" };
});
after(async () => {
  fake.closeAllConnections();
  await new Promise((r) => fake.close(r));
});
beforeEach(() => {
  seen = [];
  answers = [];
});

describe("repetition", () => {
  const FAILURES: Answer[] = [{ status: 500 }, "hang", "drop"];

  it("a POST or PATCH that n8n may have processed is sent once, and a lost answer says so", async () => {
    for (const method of ["POST", "PATCH"]) {
      for (const failure of FAILURES) {
        seen = [];
        answers = [failure];
        await assert.rejects(n8nRequest(cfg, method, "/workflows", {}), typeof failure === "string" ? /may have processed.*Check in n8n/ : /500/);
        assert.equal(seen.length, 1, `${method} ${JSON.stringify(failure)}`);
      }
    }
  });

  it("one refused with 429 is sent again", async () => {
    answers = [{ status: 429 }, { status: 200, body: '{"id":"w1"}' }];
    assert.deepEqual(await n8nRequest(cfg, "POST", "/workflows", {}), { id: "w1" });
    assert.equal(seen.length, 2);
  });

  it("GET, PUT and DELETE are still repeated", async () => {
    for (const method of ["GET", "PUT", "DELETE"]) {
      seen = [];
      answers = [method === "PUT" ? "drop" : { status: 503 }];
      await n8nRequest(cfg, method, "/workflows/w1", method === "PUT" ? {} : undefined);
      assert.equal(seen.length, 2, method);
    }
  });

  it("a webhook is never repeated, whatever the method and the failure", async () => {
    for (const method of ["GET", "POST", "PUT"]) {
      for (const failure of [...FAILURES, { status: 429 }]) {
        seen = [];
        answers = [failure];
        await assert.rejects(triggerWebhook(cfg, "bot", { method }));
        assert.equal(seen.length, 1, `${method} ${JSON.stringify(failure)}`);
      }
    }
  });

  it("nor when it answers plain text, which is its answer", async () => {
    answers = [{ status: 200, body: "ok" }];
    assert.equal(await triggerWebhook(cfg, "bot"), "ok");
    assert.equal(seen.length, 1);
  });
});

describe("webhook request", () => {
  it("does not carry the API key; the API does", async () => {
    await triggerWebhook(cfg, "/a/b", { headers: { "X-Mine": "1" }, query: { q: "a b", n: 2 } });
    await triggerWebhook(cfg, "caf%C3%A9/:id", { isTest: true });
    await healthCheck(cfg);
    await n8nRequest(cfg, "GET", "/workflows");
    assert.deepEqual(seen.map((s) => [s.line, s.headers["x-n8n-api-key"]]), [
      ["POST /webhook/a/b?q=a+b&n=2", undefined],
      ["POST /webhook-test/caf%C3%A9/:id", undefined],
      ["GET /healthz", undefined],
      ["GET /api/v1/workflows", "secret-key"],
    ]);
    assert.equal(seen[0].headers["x-mine"], "1");
  });

  it("does not leave the webhook path", async () => {
    for (const path of [
      "../api/v1/workflows", "a/../../api/v1/users", "%2e%2e/api/v1/users", ".%2E/x", "..%2fapi", "..\\api", ".\t./api/v1/users",
      " ../x", "a/..", ".. ", "./a", "bot?x=1", "bot#x", "%zz", "", "/",
    ]) {
      await assert.rejects(triggerWebhook(cfg, path), /Invalid webhookPath/, JSON.stringify(path));
    }
    assert.equal(seen.length, 0);
  });
});
