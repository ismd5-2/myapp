/** Private bridge to the Kokoro Vietnamese ONNX service; never calls an arbitrary user URL. */
module.exports = host => {
  const api = host.express.Router();
  api.use(host.middleware.auth);
  const externalApi = host.express.Router();

  const error = (res, code, message) => res.status(code).json({ status: "failed", code, message, data: null });

  async function upstream(path, options = {}) {
    const base = String(process.env.KOKORO_VI_URL || "").replace(/\/$/, "");
    const token = process.env.KOKORO_VI_TOKEN || "";
    if (!base || !token) {
      const err = new Error("tts_unconfigured");
      err.status = 503;
      throw err;
    }
    const response = await fetch(base + path, {
      ...options,
      headers: {
        ...(options.headers || {}),
        Authorization: "Bearer " + token
      },
      signal: options.signal || AbortSignal.timeout(600000)
    });
    if (!response.ok) {
      const err = new Error("tts_upstream");
      err.status =
        response.status === 401 ? 503 : [400, 404, 409, 503].includes(response.status) ? response.status : 502;
      throw err;
    }
    return response;
  }

  const endpoints = host.express.Router();
  api.use(endpoints);
  externalApi.use(endpoints);
  endpoints.get("/voices", async (req, res) => {
    try {
      const response = await upstream("/v1/voices");
      const data = await response.json();
      res.json({ status: true, code: 200, message: "successful", data });
    } catch (e) {
      error(res, e.status || 503, "tts_unavailable");
    }
  });

  endpoints.post("/speech", async (req, res) => {
    const input = String(req.body?.input || "").trim();
    const voice = String(req.body?.voice || "diem_trinh");
    const speed = Number(req.body?.speed ?? 1);
    const format = String(req.body?.response_format || "mp3");
    if (
      !input ||
      input.length > 20000 ||
      !/^[a-z_]{3,30}$/.test(voice) ||
      !Number.isFinite(speed) ||
      speed < 0.65 ||
      speed > 1.5 ||
      !["mp3", "wav"].includes(format)
    )
      return error(res, 400, "tts_invalid_input");

    try {
      const response = await upstream("/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "kokoro-vi", input, voice, speed, response_format: format })
      });
      const claimed = Number(response.headers.get("content-length") || 0);
      if (claimed > 40000000) return error(res, 502, "tts_too_large");
      const audio = Buffer.from(await response.arrayBuffer());
      if (audio.length > 40000000) return error(res, 502, "tts_too_large");
      res.set("Cache-Control", "private, no-store");
      res.set("Content-Disposition", 'attachment; filename="quangit-voice.' + format + '"');
      res.type(format === "mp3" ? "audio/mpeg" : "audio/wav").send(audio);
    } catch (e) {
      error(res, e.status || 503, "tts_unavailable");
    }
  });

  const jobs = require("./jobs")(host, endpoints, upstream, error);
  return { api, externalApi, ...jobs };
};
