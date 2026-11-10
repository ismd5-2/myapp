"use strict";
const transport = require("./adminAssistantTransport");
const AppError = require("./appError");
const MAX_TEXT = 24000;
function endpoint(profile, stream = false) {
  const base = (profile.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  switch (profile.protocol) {
    case "anthropic":
      return base + "/messages";
    case "gemini":
      return (
        base +
        "/models/" +
        encodeURIComponent(profile.model.replace(/^models\//, "")) +
        (stream ? ":streamGenerateContent?alt=sse" : ":generateContent")
      );
    case "ollama":
      return base + "/api/chat";
    case "chat_completions":
      return base + "/chat/completions";
    default:
      return base + "/responses";
  }
}
function requestBody(profile, input) {
  const protocol = profile.protocol || "responses";
  const maxTokens = input.maxTokens || profile.maxOutputTokens || 2200;
  const messages = input.messages || [];
  const tools = input.tools || [];
  const jsonMode = profile.jsonMode || "schema";
  const instructions =
    input.schema && jsonMode !== "schema"
      ? input.instructions + "\nReturn only JSON satisfying this schema: " + JSON.stringify(input.schema)
      : input.instructions;
  let body;
  if (protocol === "responses") {
    body = { model: profile.model, store: false, instructions, max_output_tokens: maxTokens, input: messages };
    if (tools.length) Object.assign(body, { tools, parallel_tool_calls: false });
    if (input.schema && jsonMode !== "prompt")
      body.text = {
        format:
          jsonMode === "object"
            ? { type: "json_object" }
            : { type: "json_schema", name: input.schemaName || "assistant_result", strict: true, schema: input.schema }
      };
  } else if (protocol === "chat_completions") {
    body = {
      model: profile.model,
      messages: [{ role: "system", content: instructions }, ...messages],
      max_tokens: maxTokens
    };
    if (tools.length)
      Object.assign(body, {
        tools: tools.map(({ type, ...tool }) => ({ type: "function", function: tool })),
        parallel_tool_calls: false
      });
    if (input.schema && jsonMode !== "prompt")
      body.response_format =
        jsonMode === "object"
          ? { type: "json_object" }
          : {
              type: "json_schema",
              json_schema: { name: input.schemaName || "assistant_result", strict: true, schema: input.schema }
            };
    if (input.stream) body.stream_options = { include_usage: true };
  } else if (protocol === "anthropic") {
    body = { model: profile.model, system: instructions, max_tokens: maxTokens, messages };
    if (input.schema && jsonMode !== "prompt") {
      body.tools = [
        {
          name: "assistant_json_result",
          description: "Return the requested structured result.",
          input_schema: input.schema
        }
      ];
      body.tool_choice = { type: "tool", name: "assistant_json_result" };
    } else if (tools.length)
      body.tools = tools.map(tool => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters
      }));
  } else if (protocol === "gemini") {
    body = {
      systemInstruction: { parts: [{ text: instructions }] },
      contents: messages.map(item => ({
        role: item.role === "assistant" ? "model" : "user",
        parts: [{ text: item.content }]
      })),
      generationConfig: { maxOutputTokens: maxTokens }
    };
    if (input.schema && jsonMode !== "prompt")
      Object.assign(body.generationConfig, {
        responseMimeType: "application/json",
        ...(jsonMode === "schema" ? { responseJsonSchema: input.schema } : {})
      });
    else if (tools.length)
      body.tools = [
        {
          functionDeclarations: tools.map(tool => ({
            name: tool.name,
            description: tool.description,
            parametersJsonSchema: tool.parameters
          }))
        }
      ];
  } else if (protocol === "ollama") {
    body = {
      model: profile.model,
      messages: [{ role: "system", content: instructions }, ...messages],
      stream: Boolean(input.stream),
      think: false,
      options: { num_predict: maxTokens }
    };
    if (tools.length)
      body.tools = tools.map(tool => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.parameters }
      }));
    if (input.schema && jsonMode !== "prompt") body.format = jsonMode === "object" ? "json" : input.schema;
  } else throw new AppError(400, "admin_ai.invalid_settings");
  if (profile.temperature !== null && profile.temperature !== undefined) {
    if (protocol === "gemini") body.generationConfig.temperature = profile.temperature;
    else if (protocol === "ollama") body.options.temperature = profile.temperature;
    else body.temperature = profile.temperature;
  }
  if (input.stream && protocol !== "gemini") body.stream = true;
  return body;
}
function headers(profile) {
  const result = { "Content-Type": "application/json" };
  if (profile.protocol === "anthropic") result["anthropic-version"] = "2023-06-01";
  if (profile.authMode === "none") return result;
  if (!profile.apiKey) throw new AppError(409, "admin_ai.not_configured");
  if (profile.protocol === "anthropic")
    Object.assign(result, { "x-api-key": profile.apiKey, "anthropic-version": "2023-06-01" });
  else if (profile.protocol === "gemini") result["x-goog-api-key"] = profile.apiKey;
  else result.Authorization = "Bearer " + profile.apiKey;
  return result;
}
function usage(input, output) {
  const known = Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0;
  return { inputTokens: known ? input : 0, outputTokens: known ? output : 0, known };
}
function normalized(protocol, data, input = {}) {
  let content = "",
    calls = [],
    tokens;
  if (protocol === "responses") {
    if (data.status !== "completed" || !Array.isArray(data.output)) throw new AppError(502, "admin_ai.incomplete");
    content = data.output
      .filter(item => item.type === "message")
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text)
      .join("\n");
    calls = data.output
      .filter(item => item.type === "function_call")
      .map(item => ({ name: item.name, arguments: item.arguments }));
    if (data.output.some(item => !["message", "reasoning", "function_call"].includes(item.type)))
      throw new AppError(502, "admin_ai.incomplete");
    tokens = usage(data.usage?.input_tokens, data.usage?.output_tokens);
  } else if (protocol === "chat_completions") {
    if (
      !Array.isArray(data.choices) ||
      data.choices.length !== 1 ||
      !["stop", "tool_calls"].includes(data.choices[0].finish_reason)
    )
      throw new AppError(502, "admin_ai.incomplete");
    const message = data.choices[0].message;
    if (!message || message.refusal) throw new AppError(502, "admin_ai.incomplete");
    content = message.content || "";
    calls = (message.tool_calls || []).map(item => ({
      name: item.function?.name,
      arguments: item.function?.arguments
    }));
    tokens = usage(data.usage?.prompt_tokens, data.usage?.completion_tokens);
  } else if (protocol === "anthropic") {
    if (!["end_turn", "tool_use"].includes(data.stop_reason) || !Array.isArray(data.content))
      throw new AppError(502, "admin_ai.incomplete");
    content = data.content
      .filter(item => item.type === "text")
      .map(item => item.text)
      .join("\n");
    calls = data.content
      .filter(item => item.type === "tool_use")
      .map(item => ({ name: item.name, arguments: JSON.stringify(item.input) }));
    if (input.schema && calls.length) {
      if (calls.length !== 1 || calls[0].name !== "assistant_json_result")
        throw new AppError(502, "admin_ai.incomplete");
      content = calls[0].arguments;
      calls = [];
    }
    tokens = usage(data.usage?.input_tokens, data.usage?.output_tokens);
  } else if (protocol === "gemini") {
    if (data.candidates?.length !== 1 || data.candidates[0].finishReason !== "STOP")
      throw new AppError(502, "admin_ai.incomplete");
    const parts = data.candidates[0].content?.parts || [];
    content = parts
      .filter(item => typeof item.text === "string" && !item.thought)
      .map(item => item.text)
      .join("");
    calls = parts
      .filter(item => item.functionCall)
      .map(item => ({ name: item.functionCall.name, arguments: JSON.stringify(item.functionCall.args) }));
    tokens = usage(data.usageMetadata?.promptTokenCount, data.usageMetadata?.candidatesTokenCount);
  } else {
    if (data.done !== true || (data.done_reason && data.done_reason !== "stop"))
      throw new AppError(502, "admin_ai.incomplete");
    content = data.message?.content || "";
    calls = (data.message?.tool_calls || []).map(item => ({
      name: item.function?.name,
      arguments: JSON.stringify(item.function?.arguments)
    }));
    tokens = usage(data.prompt_eval_count, data.eval_count);
  }
  if (
    typeof content !== "string" ||
    content.length > (input.schema ? 128000 : MAX_TEXT) ||
    calls.length > 1 ||
    (!content.trim() && !calls.length)
  )
    throw new AppError(502, "admin_ai.incomplete");
  if (input.schema && calls.length) throw new AppError(502, "admin_ai.incomplete");
  return { content, calls, usage: tokens };
}
async function* frames(response, ndjson = false) {
  const decoder = new TextDecoder();
  let buffer = "",
    bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > transport.MAX_BYTES) throw new AppError(502, "admin_ai.provider_too_large");
    buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, "\n");
    const separator = ndjson ? "\n" : "\n\n";
    let end;
    while ((end = buffer.indexOf(separator)) >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + separator.length);
      const value = ndjson
        ? frame
        : frame
            .split("\n")
            .filter(line => line.startsWith("data:"))
            .map(line => line.slice(5).trimStart())
            .join("\n");
      if (value.trim() && value !== "[DONE]") yield JSON.parse(value);
    }
    if (buffer.length > 262144) throw new AppError(502, "admin_ai.provider_too_large");
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    const value = ndjson
      ? buffer.trim()
      : buffer
          .split("\n")
          .filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).trimStart())
          .join("\n");
    if (value && value !== "[DONE]") yield JSON.parse(value);
  }
}
async function streamed(protocol, response, input) {
  let text = "",
    done = false,
    last = null,
    finish = "",
    tokens = usage(),
    inputTokens;
  const calls = new Map();
  const append = delta => {
    if (typeof delta !== "string") throw new AppError(502, "admin_ai.incomplete");
    text += delta;
    if (text.length > MAX_TEXT) throw new AppError(502, "admin_ai.incomplete");
    input.onDelta?.(delta);
  };
  for await (const frame of frames(response, protocol === "ollama")) {
    if (frame.error || frame.type === "error" || /response\.(failed|incomplete)/.test(frame.type || ""))
      throw new AppError(502, "admin_ai.incomplete");
    if (protocol === "responses") {
      if (frame.type === "response.output_text.delta") append(frame.delta);
      if (frame.type === "response.completed") {
        last = frame.response;
        done = true;
      }
    } else if (protocol === "chat_completions") {
      if (frame.usage) tokens = usage(frame.usage.prompt_tokens, frame.usage.completion_tokens);
      for (const choice of frame.choices || []) {
        if (choice.index !== 0) throw new AppError(502, "admin_ai.incomplete");
        if (choice.delta?.content) append(choice.delta.content);
        for (const call of choice.delta?.tool_calls || []) {
          const current = calls.get(call.index) || { name: "", arguments: "" };
          current.name += call.function?.name || "";
          current.arguments += call.function?.arguments || "";
          if (current.arguments.length > 8000 || calls.size > 1) throw new AppError(502, "admin_ai.incomplete");
          calls.set(call.index, current);
        }
        if (choice.finish_reason) {
          finish = choice.finish_reason;
          done = true;
        }
      }
    } else if (protocol === "anthropic") {
      if (frame.type === "message_start") inputTokens = frame.message?.usage?.input_tokens;
      if (frame.type === "content_block_start" && frame.content_block?.type === "tool_use")
        calls.set(frame.index, { name: frame.content_block.name, arguments: "" });
      if (frame.type === "content_block_delta") {
        if (frame.delta?.type === "text_delta") append(frame.delta.text);
        if (frame.delta?.type === "input_json_delta") {
          const current = calls.get(frame.index);
          if (!current) throw new AppError(502, "admin_ai.incomplete");
          current.arguments += frame.delta.partial_json;
          if (current.arguments.length > 8000) throw new AppError(502, "admin_ai.incomplete");
        }
      }
      if (frame.type === "message_delta") {
        finish = frame.delta?.stop_reason || "";
        tokens = usage(inputTokens, frame.usage?.output_tokens);
      }
      if (frame.type === "message_stop") done = true;
    } else if (protocol === "gemini") {
      const candidate = frame.candidates?.[0];
      for (const part of candidate?.content?.parts || []) {
        if (typeof part.text === "string" && !part.thought) append(part.text);
        if (part.functionCall)
          calls.set(calls.size, { name: part.functionCall.name, arguments: JSON.stringify(part.functionCall.args) });
      }
      if (frame.usageMetadata)
        tokens = usage(frame.usageMetadata.promptTokenCount, frame.usageMetadata.candidatesTokenCount);
      if (candidate?.finishReason) {
        finish = candidate.finishReason;
        done = true;
      }
    } else {
      if (frame.message?.content) append(frame.message.content);
      for (const call of frame.message?.tool_calls || [])
        calls.set(calls.size, { name: call.function?.name, arguments: JSON.stringify(call.function?.arguments) });
      if (frame.done === true) {
        done = true;
        finish = frame.done_reason || "stop";
        tokens = usage(frame.prompt_eval_count, frame.eval_count);
      }
    }
    if (calls.size > 1) throw new AppError(502, "admin_ai.incomplete");
  }
  if (!done) throw new AppError(502, "admin_ai.incomplete");
  if (protocol === "responses") return normalized(protocol, last, input);
  const validFinish =
    protocol === "anthropic" ? ["end_turn", "tool_use"] : protocol === "gemini" ? ["STOP"] : ["stop", "tool_calls"];
  if (!validFinish.includes(finish) || (!text.trim() && !calls.size)) throw new AppError(502, "admin_ai.incomplete");
  return { content: text, calls: [...calls.values()], usage: tokens };
}
async function complete(profile, input, fetcher) {
  const protocol = profile.protocol || "responses";
  const body = requestBody(profile, input);
  const timeoutMs = (profile.timeoutSeconds || 60) * 1000;
  const signal = input.signal
    ? AbortSignal.any([input.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  let response;
  try {
    const options = {
      method: "POST",
      redirect: "error",
      signal,
      timeoutMs,
      headers: headers(profile),
      body: JSON.stringify(body)
    };
    response = await (
      fetcher || ((url, value) => transport.request(url, value, { network: profile.network || "public" }))
    )(endpoint(profile, input.stream), options);
    if (!response.ok) {
      response.cancel?.();
      throw new AppError(
        response.status === 429 ? 429 : 502,
        [401, 403].includes(response.status) ? "admin_ai.provider_auth" : "admin_ai.provider_error",
        { status: response.status }
      );
    }
    const result = input.stream
      ? await streamed(protocol, response, input)
      : normalized(protocol, await response.json(), input);
    if (!input.tools?.length && result.calls.length) throw new AppError(502, "admin_ai.incomplete");
    return result;
  } catch (error) {
    response?.cancel?.();
    if (error instanceof AppError) throw error;
    if (input.signal?.aborted) throw new AppError(409, "admin_ai.cancelled");
    if (signal.aborted) throw new AppError(504, "admin_ai.provider_timeout");
    throw new AppError(502, "admin_ai.provider_unavailable");
  }
}
module.exports = { complete, normalized, streamed, frames, endpoint, requestBody, headers, usage };
