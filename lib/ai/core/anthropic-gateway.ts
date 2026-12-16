/**
 * Claude (Anthropic) support for every AI feature without rewriting each caller.
 *
 * Callers still build OpenAI-shaped requests (Responses API or Chat
 * Completions). When the saved key is an Anthropic key (`sk-ant-…`) the request
 * is translated to the Messages API, sent to Anthropic, and the reply is
 * translated back to the OpenAI shape the caller already parses (including web
 * search sources). Nothing is persisted and the destination is fixed.
 */
export const ANTHROPIC_URL = "https://api.anthropic.com/v1";
export const ANTHROPIC_VERSION = "2023-06-01";
export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-5";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function isAnthropicKey(key: string | null | undefined): boolean {
  return typeof key === "string" && /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key.trim());
}

export function bearerKey(headers: HeadersInit | undefined): string | null {
  const auth = new Headers(headers).get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

function partsText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((p) => str(rec(p).text)).filter(Boolean).join("\n");
}

function jsonInstruction(format: Rec | null): string {
  if (!format) return "";
  if (format.type === "json_schema") {
    const schema = rec(format.json_schema).schema ?? format.schema;
    return `Return only valid JSON, with no markdown fences or commentary${schema ? `, matching this JSON schema: ${JSON.stringify(schema)}` : ""}.`;
  }
  if (format.type === "json_object") return "Return only valid JSON, with no markdown fences or commentary.";
  return "";
}

/** OpenAI Responses / Chat Completions body -> Anthropic Messages body. */
export function toAnthropicRequest(kind: "responses" | "chat", body: Rec, model: string): Rec {
  const system: string[] = [];
  const messages: { role: "user" | "assistant"; content: string }[] = [];
  const push = (role: string, content: unknown) => {
    const text = partsText(content);
    if (!text.trim()) return;
    if (role === "system" || role === "developer") { system.push(text); return; }
    const r = role === "assistant" ? "assistant" : "user";
    const last = messages[messages.length - 1];
    if (last && last.role === r) last.content += `\n\n${text}`; else messages.push({ role: r, content: text });
  };
  if (kind === "responses") {
    if (typeof body.instructions === "string") system.push(body.instructions);
    if (typeof body.input === "string") push("user", body.input);
    else if (Array.isArray(body.input)) for (const item of body.input) push(str(rec(item).role) || "user", rec(item).content);
  } else if (Array.isArray(body.messages)) {
    for (const item of body.messages) push(str(rec(item).role), rec(item).content);
  }
  if (!messages.length || messages[0]!.role !== "user") messages.unshift({ role: "user", content: "Proceed." });

  const format = kind === "responses" ? (rec(rec(body.text).format).type ? rec(rec(body.text).format) : null) : (rec(body.response_format).type ? rec(body.response_format) : null);
  const json = jsonInstruction(format);
  if (json) system.push(json);

  const maxTokens = Number(body.max_output_tokens ?? body.max_completion_tokens ?? body.max_tokens);
  const out: Rec = { model, max_tokens: Number.isFinite(maxTokens) && maxTokens > 0 ? Math.min(Math.floor(maxTokens), 64000) : 4096, messages };
  if (system.length) out.system = system.join("\n\n");
  const temperature = Number(body.temperature);
  if (body.temperature !== undefined && Number.isFinite(temperature)) out.temperature = Math.min(1, Math.max(0, temperature));
  if (Array.isArray(body.tools) && body.tools.some((t) => rec(t).type === "web_search" || str(rec(t).type).startsWith("web_search"))) {
    const uses = Number(body.max_tool_calls);
    out.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: Number.isFinite(uses) && uses > 0 ? uses : 5 }];
    if (body.tool_choice === "required") out.tool_choice = { type: "any" };
  }
  return out;
}

const stripFence = (t: string) => t.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

/** Anthropic Messages reply -> the OpenAI shape the caller parses. */
export function fromAnthropicResponse(kind: "responses" | "chat", payload: unknown, jsonMode: boolean): Rec {
  const body = rec(payload);
  const blocks = Array.isArray(body.content) ? body.content.map(rec) : [];
  const sources: { url: string; title: string }[] = [];
  const seen = new Set<string>();
  const addSource = (url: unknown, title: unknown) => {
    const u = str(url);
    if (u && !seen.has(u)) { seen.add(u); sources.push({ url: u, title: str(title) || u }); }
  };
  const queries: string[] = [];
  const annotations: Rec[] = [];
  let text = "";
  for (const b of blocks) {
    if (b.type === "server_tool_use" && b.name === "web_search") { const q = str(rec(b.input).query); if (q) queries.push(q); }
    else if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) addSource(rec(r).url, rec(r).title);
    else if (b.type === "text") {
      text += str(b.text);
      for (const c of Array.isArray(b.citations) ? b.citations.map(rec) : []) { addSource(c.url, c.title); if (c.url) annotations.push({ type: "url_citation", url: str(c.url), title: str(c.title) }); }
    }
  }
  if (jsonMode) text = stripFence(text);
  const stop = body.stop_reason;
  const complete = stop === "end_turn" || stop === "stop_sequence" || stop === "tool_use" || stop === "pause_turn";
  if (kind === "chat") {
    return { id: body.id, object: "chat.completion", model: body.model, choices: [{ index: 0, finish_reason: stop === "max_tokens" ? "length" : "stop", message: { role: "assistant", content: text } }] };
  }
  const output: Rec[] = [];
  if (queries.length || sources.length) output.push({ type: "web_search_call", status: "completed", action: { type: "search", queries, sources } });
  output.push({ type: "message", role: "assistant", status: "completed", content: stop === "refusal" ? [{ type: "refusal", refusal: "refused" }] : [{ type: "output_text", text, annotations }] });
  return { id: body.id, object: "response", model: body.model, status: complete ? "completed" : "incomplete", output, output_text: text };
}

export function anthropicErrorResponse(status: number, payload: unknown): Response {
  const err = rec(rec(payload).error);
  const type = str(err.type);
  const code = status === 404 || type === "not_found_error" ? "model_not_found" : /credit|billing|balance/i.test(str(err.message)) ? "insufficient_quota" : type === "rate_limit_error" ? "rate_limit_exceeded" : type;
  // Only a controlled code leaves this boundary; Anthropic's message can echo request content.
  return new Response(JSON.stringify({ error: { code, type, param: type === "not_found_error" ? "model" : undefined } }), { status, headers: { "content-type": "application/json" } });
}

/** A fetch that accepts OpenAI-shaped calls made with an Anthropic key. */
export async function anthropicFetch(url: string, init: RequestInit, resolveModel: (requested: string) => Promise<string>, fetcher: typeof fetch = fetch): Promise<Response> {
  const key = bearerKey(init.headers);
  const path = new URL(url).pathname;
  const kind = /\/responses$/.test(path) ? "responses" : /\/chat\/completions$/.test(path) ? "chat" : null;
  if (!key || !kind || typeof init.body !== "string") return new Response(JSON.stringify({ error: { code: "unsupported_endpoint" } }), { status: 400 });
  const body = rec(JSON.parse(init.body));
  const model = await resolveModel(str(body.model));
  const request = toAnthropicRequest(kind, body, model);
  const format = kind === "responses" ? rec(rec(body.text).format) : rec(body.response_format);
  const jsonMode = typeof format.type === "string" && format.type.startsWith("json");
  const response = await fetcher(`${ANTHROPIC_URL}/messages`, {
    method: "POST", signal: init.signal, redirect: "error", cache: "no-store",
    headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) return anthropicErrorResponse(response.status, payload);
  return new Response(JSON.stringify(fromAnthropicResponse(kind, payload, jsonMode)), { status: 200, headers: { "content-type": "application/json" } });
}

/** Metadata-only access check used by the dashboard "test" button (no generation). */
export async function testAnthropicModel(key: string, model: string, fetcher: typeof fetch = fetch): Promise<Response> {
  return fetcher(`${ANTHROPIC_URL}/models/${encodeURIComponent(model)}`, { headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION }, signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store" });
}
