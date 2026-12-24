/**
 * The server as a client runs it (stdio) against a fake n8n that only has the routes of the real public API
 * (openapi.yml of n8n 2.50.18). The MCP client checks every answer against the tool's outputSchema.
 */

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { executionView } from "../src/views.js";

type Res = { content: { text: string }[]; structuredContent?: Record<string, any>; isError?: boolean };

const TAGS = [{ id: "t1", name: "bot" }];
const workflow = (id: number) => ({
  id: `w${id}`, name: `Flow ${id}`, active: id % 2 === 0, isArchived: false, createdAt: "2026-01-01", updatedAt: "2026-01-02",
  tags: [{ ...TAGS[0], createdAt: "2026-01-01" }], settings: {}, connections: {}, nodes: [{ parameters: { code: "x".repeat(50_000) } }],
});
const LONG = "y".repeat(100_000);
const EXECUTION = {
  id: "7", status: "error", finished: false, startedAt: "2026-01-02", workflowId: "w1",
  data: {
    startData: {},
    executionData: { nodeExecutionStack: [LONG] },
    resultData: {
      lastNodeExecuted: "Call GLPI",
      error: { message: "403 - forbidden", node: { name: "Call GLPI" } },
      runData: {
        Webhook: [{ startTime: 1, executionTime: 2, executionStatus: "success", data: { main: [[{ json: { ok: true } }]] } }],
        Big: [{ startTime: 1, executionTime: 2, executionStatus: "success", data: { main: [[{ json: { LONG } }]] } }],
        "Call GLPI": [{ startTime: 3, executionTime: 4, executionStatus: "error", error: { message: "403 - forbidden" } }],
      },
    },
  },
  workflowData: { ...workflow(1) },
};

const requests: string[] = [];
let fake: Server;
let client: Client;

before(async () => {
  fake = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const route = `${req.method} ${url.pathname.replace("/api/v1", "")}`;
    requests.push(`${route}${url.search}`);
    const send = (body: unknown, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    req.resume();
    if (route === "GET /workflows") {
      return url.searchParams.get("cursor") === "next"
        ? send({ data: [workflow(100)], nextCursor: null })
        : send({ data: Array.from({ length: 100 }, (_, i) => workflow(i)), nextCursor: "next" });
    }
    if (route === "GET /workflows/w1/tags" || route === "PUT /workflows/w1/tags") return send(TAGS);
    if (route === "GET /tags") return send({ data: TAGS, nextCursor: null });
    if (route === "GET /executions/7") {
      const { data, workflowData, ...summary } = EXECUTION;
      return send(url.searchParams.get("includeData") === "true" ? EXECUTION : summary);
    }
    if (route === "POST /data-tables/d1/rows") return send([{ id: 1 }]);
    return send({ message: "not found" }, 404);
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  const { port } = fake.address() as { port: number };
  client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    env: { PATH: process.env.PATH ?? "", N8N_BASE_URL: `http://127.0.0.1:${port}`, N8N_API_KEY: "test", N8N_MAX_RETRIES: "0" },
  }));
  await client.listTools(); // from here on the client validates structuredContent
});

after(async () => {
  await client.close();
  await new Promise((r) => fake.close(r));
});

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as Res;

describe("workflow listing", () => {
  it("has no definitions, and the cursor reaches the next page", async () => {
    const first = await call("n8n_list_workflows");
    assert.equal(first.structuredContent!.data.length, 100);
    assert.deepEqual(first.structuredContent!.data[2], {
      id: "w2", name: "Flow 2", active: true, isArchived: false, createdAt: "2026-01-01", updatedAt: "2026-01-02", tags: TAGS,
    });
    assert.ok(first.content[0].text.length < 40_000, `${first.content[0].text.length} characters`);
    const next = await call("n8n_list_workflows", { cursor: first.structuredContent!.nextCursor, limit: 10 });
    assert.deepEqual(next.structuredContent!.data.map((w: any) => w.id), ["w100"]);
    assert.equal(next.structuredContent!.nextCursor, null);
    assert.equal(requests.at(-1), "GET /workflows?limit=10&cursor=next");
  });
});

describe("answers that are lists", () => {
  it("workflow tags, read and replaced, come as data", async () => {
    assert.deepEqual((await call("n8n_get_workflow_tags", { workflowId: "w1" })).structuredContent, { data: TAGS });
    const put = await call("n8n_update_workflow_tags", { workflowId: "w1", tagIds: [{ id: "t1" }] });
    assert.equal(put.isError, undefined);
    assert.deepEqual(put.structuredContent, { data: TAGS });
  });

  it("so do rows inserted with returnType all", async () => {
    const res = await call("n8n_insert_datatable_rows", { dataTableId: "d1", data: [{ a: 1 }], returnType: "all" });
    assert.deepEqual(res.structuredContent, { data: [{ id: 1 }] });
  });

  it("the instance tags keep their shape", async () => {
    assert.deepEqual((await call("n8n_list_tags")).structuredContent, { data: TAGS, nextCursor: null });
  });
});

describe("execution", () => {
  it("without includeData is the status only", async () => {
    const res = await call("n8n_get_execution", { executionId: "7" });
    assert.equal(requests.at(-1), "GET /executions/7");
    assert.equal(res.structuredContent!.status, "error");
    assert.equal(res.structuredContent!.nodes, undefined);
  });

  it("with it, shows the error and each node, within the limit, without the definition", async () => {
    const res = await call("n8n_get_execution", { executionId: "7", includeData: true, maxChars: 5000 });
    const e = res.structuredContent!;
    assert.equal(e.error.message, "403 - forbidden");
    assert.equal(e.lastNodeExecuted, "Call GLPI");
    assert.equal(e.workflowName, "Flow 1");
    assert.equal(e.workflowData, undefined);
    assert.deepEqual(e.nodes.Webhook[0].output, { main: [[{ json: { ok: true } }]] });
    assert.equal(e.nodes["Call GLPI"][0].error.message, "403 - forbidden");
    assert.equal(e.nodes.Big[0].output.truncated, true);
    assert.ok(e.nodes.Big[0].output.start.length > 4000);
    assert.ok(res.content[0].text.length < 9000, `${res.content[0].text.length} characters`);
  });

  it("node reads one of them, and a wrong name lists the ones that ran", async () => {
    const one = await call("n8n_get_execution", { executionId: "7", node: "Big", maxChars: 200_000 });
    assert.equal(requests.at(-1), "GET /executions/7?includeData=true");
    assert.deepEqual(Object.keys(one.structuredContent!.nodes), ["Big"]);
    assert.equal(one.structuredContent!.nodes.Big[0].output.main[0][0].json.LONG, LONG);
    const none = await call("n8n_get_execution", { executionId: "7", node: "x" });
    assert.match(none.structuredContent!.note, /did not run.*Webhook, Big, Call GLPI/);
  });

  it("a node in a loop shows the last runs; an execution without data says so", () => {
    const runs = Array.from({ length: 500 }, (_, i) => ({ startTime: i, data: { main: [[{ json: { i } }]] } }));
    const v = executionView({ id: "1", data: { resultData: { runData: { Loop: runs } } } }) as Record<string, any>;
    assert.equal(v.nodes.Loop.length, 20);
    assert.equal(v.nodes.Loop[19].startTime, 499);
    assert.match(v.note, /last 20 runs.*"Loop" \(500\)/);
    assert.match(executionView({ id: "1", dataTooLargeToDisplay: true }).note as string, /no data/);
  });
});

describe("tools and errors", () => {
  it("there is no tool for a route the API does not have", async () => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 42);
    assert.ok(!tools.some((t) => t.name === "n8n_execute_workflow"));
  });

  it("an API error reaches the client as such, also on a tool with a strict output", async () => {
    const res = await call("n8n_delete_execution", { executionId: "404" });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /404 Not Found/);
  });
});
