import assert from "node:assert/strict";
import test from "node:test";
import { anthropicFetch, fromAnthropicResponse, isAnthropicKey, toAnthropicRequest } from "../../lib/ai/core/anthropic-gateway";
import { AiConnectionConfig, type AiConnectionRecord } from "../../lib/ai/core/connection-config";

const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";

test("Claude keys are recognised, OpenAI keys are not", () => {
  assert.equal(isAnthropicKey(KEY), true);
  assert.equal(isAnthropicKey("sk-proj-abcdefghijklmnopqrstuvwxyz"), false);
  assert.equal(isAnthropicKey(null), false);
});

test("Responses request with web search and JSON mode becomes a Messages request", () => {
  const out = toAnthropicRequest("responses", {
    model: "gpt-4.1-mini", instructions: "Be brief.", max_output_tokens: 3200, max_tool_calls: 2, temperature: 0.4,
    tools: [{ type: "web_search" }], tool_choice: "required", text: { format: { type: "json_object" } },
    input: [{ role: "system", content: "Return JSON." }, { role: "user", content: "hello" }],
  }, "claude-sonnet-5-5") as Record<string, unknown>;
  assert.equal(out.model, "claude-sonnet-5-5");
  assert.equal(out.max_tokens, 3200);
  assert.match(String(out.system), /Be brief\.[\s\S]*Return JSON\.[\s\S]*valid JSON/);
  assert.deepEqual(out.messages, [{ role: "user", content: "hello" }]);
  assert.deepEqual(out.tools, [{ type: "web_search_20250305", name: "web_search", max_uses: 2 }]);
  assert.deepEqual(out.tool_choice, { type: "any" });
});

test("Chat Completions messages map system/user and start with a user turn", () => {
  const out = toAnthropicRequest("chat", { messages: [{ role: "system", content: "S" }, { role: "user", content: "A" }, { role: "user", content: "B" }] }, "claude-x") as { system: string; messages: unknown[]; max_tokens: number };
  assert.equal(out.system, "S");
  assert.deepEqual(out.messages, [{ role: "user", content: "A\n\nB" }]);
  assert.equal(out.max_tokens, 4096);
});

test("Anthropic reply is returned in the OpenAI shapes callers parse, with web sources", () => {
  const payload = { id: "m1", model: "claude-x", stop_reason: "end_turn", content: [
    { type: "server_tool_use", name: "web_search", input: { query: "q1" } },
    { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://a.example/x", title: "A" }] },
    { type: "text", text: "```json\n{\"ok\":true}\n```", citations: [{ type: "web_search_result_location", url: "https://b.example/y", title: "B" }] },
  ] };
  const r = fromAnthropicResponse("responses", payload, true) as { status: string; output_text: string; output: { type: string; action?: { sources: { url: string }[] }; content?: { annotations: unknown[] }[] }[] };
  assert.equal(r.status, "completed");
  assert.equal(r.output_text, '{"ok":true}');
  assert.equal(r.output[0]!.type, "web_search_call");
  assert.deepEqual(r.output[0]!.action!.sources.map((s) => s.url), ["https://a.example/x", "https://b.example/y"]);
  assert.equal(r.output[1]!.content![0]!.annotations.length, 1);
  const c = fromAnthropicResponse("chat", payload, true) as { choices: { message: { content: string } }[] };
  assert.equal(c.choices[0]!.message.content, '{"ok":true}');
  assert.equal((fromAnthropicResponse("responses", { ...payload, stop_reason: "max_tokens" }, true) as { status: string }).status, "incomplete");
});

test("gateway sends x-api-key to the fixed Anthropic host and never forwards the Bearer header", async () => {
  let seen: { url: string; headers: Headers; body: Record<string, unknown> } | null = null;
  const fake = (async (url: string, init: RequestInit) => {
    seen = { url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) };
    return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "hi" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const res = await anthropicFetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: "gpt-4o-mini", messages: [{ role: "user", content: "x" }] }) }, async () => "claude-sonnet-5-5", fake);
  assert.equal(seen!.url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen!.headers.get("x-api-key"), KEY);
  assert.equal(seen!.headers.get("authorization"), null);
  assert.equal(seen!.body.model, "claude-sonnet-5-5");
  assert.equal(((await res.json()) as { choices: { message: { content: string } }[] }).choices[0]!.message.content, "hi");
  const failed = await anthropicFetch("https://api.openai.com/v1/responses", { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: "{}" }, async () => "m", (async () => new Response(JSON.stringify({ error: { type: "authentication_error", message: "secret echo" } }), { status: 401 })) as unknown as typeof fetch);
  assert.equal(failed.status, 401);
  assert.doesNotMatch(await failed.text(), /secret echo/);
});

function memoryStore() {
  let row: AiConnectionRecord | null = null;
  return { read: async () => row, replace: async (expected: string | null, value: AiConnectionRecord) => { if ((row?.revision ?? null) !== expected) return false; row = value; return true; } };
}
const env = { DATABASE_URL: "mongodb://x", INTEGRATION_SETTINGS_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" } as unknown as NodeJS.ProcessEnv;

test("saving a Claude key requires a claude model and reports the provider", async () => {
  const config = new AiConnectionConfig(memoryStore(), env);
  await assert.rejects(config.save({ revision: null, enabled: true, model: "gpt-4o-mini", apiKey: KEY }), /AI_MODEL_PROVIDER_MISMATCH/);
  const snap = await config.save({ revision: null, enabled: true, model: "claude-sonnet-5-5", apiKey: KEY });
  assert.equal(snap.provider, "anthropic");
  assert.equal(snap.keyPresent, true);
  const rt = await config.runtime("core");
  assert.equal(rt.apiKey, KEY);
  assert.equal(rt.provider, "anthropic");
  const test = await config.test({ model: "claude-sonnet-5-5" }, (async () => new Response(JSON.stringify({ id: "claude-sonnet-5-5", type: "model" }), { status: 200 })) as unknown as typeof fetch);
  assert.equal(test.check, "MODEL_ACCESS");
});
