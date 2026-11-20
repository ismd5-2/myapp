"use strict";
const http = require("node:http");
async function createProviderFixture() {
  const state = { calls: 0, closedStreams: 0, requests: [], headers: [] };
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 500000) throw Error("fixture_body_bound");
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const protocol = req.url.split("/")[2];
      state.calls++;
      state.requests.push(body);
      state.headers.push(req.headers);
      if (body.model === "fixture-error") {
        res.writeHead(429);
        res.end("fixture-provider-secret must never be echoed");
        return;
      }
      const messages =
        body.input ||
        body.messages ||
        (body.contents || []).map(item => ({ role: item.role, content: item.parts?.map(part => part.text).join("") }));
      const instructions =
        body.instructions ||
        body.system ||
        body.systemInstruction?.parts?.[0]?.text ||
        messages.find(item => item.role === "system")?.content ||
        "";
      let schema =
        body.text?.format?.schema ||
        body.response_format?.json_schema?.schema ||
        body.generationConfig?.responseJsonSchema ||
        (typeof body.format === "object" ? body.format : null);
      if (!schema && instructions.includes("Return only JSON satisfying this schema: "))
        schema = JSON.parse(instructions.split("Return only JSON satisfying this schema: ")[1]);
      const tool = body.tools?.[0]?.function || body.tools?.[0]?.functionDeclarations?.[0] || body.tools?.[0];
      if (protocol === "anthropic" && tool?.name === "assistant_json_result") schema = tool.input_schema;
      const probeSchema = tool?.parameters || tool?.input_schema || tool?.parametersJsonSchema;
      const nonce = schema?.properties?.nonce?.enum?.[0] || probeSchema?.properties?.nonce?.enum?.[0];
      const lastUser =
        messages.filter(item => item.role === "user" && !String(item.content).startsWith("READ-ONLY EVIDENCE")).at(-1)
          ?.content || "";
      let text = /^[a-f0-9]{16}$/.test(lastUser) ? lastUser : "Fixture response\nComplete.";
      if (
        state.failPlainChat &&
        /^[a-f0-9]{16}$/.test(lastUser) &&
        !schema &&
        !tool &&
        !body.stream &&
        !req.url.includes(":streamGenerateContent")
      )
        text = "Fixture does not echo plain nonce";
      let call = null;
      if (tool?.name === "assistant_probe") call = { name: "assistant_probe", args: { nonce } };
      else if (schema) {
        let result;
        if (schema.properties?.nonce) result = { nonce };
        else if (schema.properties?.paths)
          result = {
            paths: [
              schema.properties.paths.items.enum.find(value => value === "admin-assets/js/audit-log.js") ||
                schema.properties.paths.items.enum[0]
            ]
          };
        else {
          const context = JSON.parse(lastUser).files[0];
          result = {
            summary: "Fixture repair transport",
            files: [{ path: context.path, content: context.content + "\n// isolated provider fixture change\n" }]
          };
        }
        if (protocol === "anthropic" && tool?.name === "assistant_json_result")
          call = { name: tool.name, args: result };
        else text = JSON.stringify(result);
      }
      const slow = lastUser.includes("stream sample");
      if (slow) text = "fixture-provider-secret\nA later line.\n";
      const streaming = body.stream === true || req.url.includes(":streamGenerateContent");
      const result = () => {
        if (protocol === "responses")
          return {
            status: "completed",
            output: call
              ? [{ type: "function_call", name: call.name, arguments: JSON.stringify(call.args) }]
              : [{ type: "message", content: [{ type: "output_text", text }] }],
            usage: { input_tokens: 11, output_tokens: 7 }
          };
        if (protocol === "chat_completions")
          return {
            choices: [
              {
                index: 0,
                finish_reason: call ? "tool_calls" : "stop",
                message: call
                  ? {
                      content: null,
                      tool_calls: [
                        { type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }
                      ]
                    }
                  : { role: "assistant", content: text }
              }
            ],
            usage: { prompt_tokens: 11, completion_tokens: 7 }
          };
        if (protocol === "anthropic")
          return {
            stop_reason: call ? "tool_use" : "end_turn",
            content: call ? [{ type: "tool_use", name: call.name, input: call.args }] : [{ type: "text", text }],
            usage: { input_tokens: 11, output_tokens: 7 }
          };
        if (protocol === "gemini")
          return {
            candidates: [
              {
                finishReason: "STOP",
                content: { parts: call ? [{ functionCall: { name: call.name, args: call.args } }] : [{ text }] }
              }
            ],
            usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7 }
          };
        return {
          done: true,
          done_reason: "stop",
          message: call
            ? { tool_calls: [{ function: { name: call.name, arguments: call.args } }] }
            : { role: "assistant", content: text },
          prompt_eval_count: 11,
          eval_count: 7
        };
      };
      if (!streaming) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(result()));
        return;
      }
      res.setHeader("content-type", protocol === "ollama" ? "application/x-ndjson" : "text/event-stream");
      const emit = frame =>
        res.write(
          (protocol === "ollama" ? "" : "data: ") + JSON.stringify(frame) + (protocol === "ollama" ? "\n" : "\n\n")
        );
      if (protocol === "anthropic") emit({ type: "message_start", message: { usage: { input_tokens: 11 } } });
      const delta = chunk => {
        if (protocol === "responses") emit({ type: "response.output_text.delta", delta: chunk });
        else if (protocol === "chat_completions")
          emit({ choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] });
        else if (protocol === "anthropic")
          emit({ type: "content_block_delta", delta: { type: "text_delta", text: chunk } });
        else if (protocol === "gemini") emit({ candidates: [{ content: { parts: [{ text: chunk }] } }] });
        else emit({ message: { content: chunk }, done: false });
      };
      const finish = () => {
        if (protocol === "responses") emit({ type: "response.completed", response: result() });
        else if (protocol === "chat_completions")
          emit({
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 11, completion_tokens: 7 }
          });
        else if (protocol === "anthropic") {
          emit({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } });
          emit({ type: "message_stop" });
        } else if (protocol === "gemini")
          emit({
            candidates: [{ finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7 }
          });
        else emit({ done: true, done_reason: "stop", prompt_eval_count: 11, eval_count: 7 });
        res.end();
      };
      if (slow) {
        delta(text.slice(0, 12));
        delta(text.slice(12, text.indexOf("\n") + 1));
        const timer = setTimeout(() => {
          delta("A later line.\n");
          finish();
        }, 5000);
        timer.unref();
        res.on("close", () => {
          clearTimeout(timer);
          if (!res.writableEnded) state.closedStreams++;
        });
      } else {
        delta(text);
        finish();
      }
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end("fixture_failure");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    state,
    url: "http://127.0.0.1:" + server.address().port,
    async close() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  };
}
module.exports = { createProviderFixture };
