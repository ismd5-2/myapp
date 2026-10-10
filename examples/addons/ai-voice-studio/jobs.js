/** Owner mapping stays in Mongo; the private model service owns its bounded disk queue. */
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
module.exports = (host, endpoints, upstream, error) => {
  const Job = host.model(
    "VoiceJob",
    new host.mongoose.Schema(
      {
        owner: { type: host.mongoose.Schema.Types.ObjectId, required: true, index: true },
        providerId: { type: String, required: true, unique: true },
        revision: Number,
        status: String,
        completedChunks: Number,
        totalChunks: Number,
        progress: Number,
        response_format: String,
        error: String,
        expiresAt: { type: Date, required: true, index: { expires: 0 } }
      },
      { timestamps: true }
    )
  );
  const owner = req => req.user?._id || req.user?.id;
  const serialize = row => ({
    id: String(row._id),
    revision: row.revision,
    status: row.status,
    completedChunks: row.completedChunks,
    totalChunks: row.totalChunks,
    progress: row.progress,
    response_format: row.response_format,
    expiresAt: row.expiresAt,
    error: row.error || ""
  });
  const emit = row =>
    host.services.realtime.emitLocalUser(String(row.owner), "addon:ai-voice-studio:job", serialize(row));
  async function owned(req) {
    if (!owner(req) || !/^[a-f0-9]{24}$/.test(String(req.params.id))) return null;
    return Job.findOne({ _id: req.params.id, owner: owner(req), expiresAt: { $gt: new Date() } }).lean();
  }
  async function sync(row, action = "") {
    const response = await upstream("/v1/jobs/" + row.providerId + (action ? "/" + action : ""), {
      method: action ? "POST" : "GET",
      signal: AbortSignal.timeout(15000)
    });
    const data = await response.json();
    const update = {
      revision: data.revision,
      status: data.status,
      completedChunks: data.completedChunks,
      totalChunks: data.totalChunks,
      progress: data.progress,
      error: data.error || ""
    };
    const updated = await Job.findOneAndUpdate(
      { _id: row._id, owner: row.owner, $or: [{ revision: { $lt: data.revision } }, { revision: { $exists: false } }] },
      { $set: update },
      { new: true }
    ).lean();
    if (!stopped && updated && Object.keys(update).some(key => row[key] !== update[key])) emit(updated);
    return updated || (await Job.findOne({ _id: row._id, owner: row.owner }).lean()) || row;
  }
  const route = handler => async (req, res) => {
    try {
      await handler(req, res);
    } catch (e) {
      if (!res.headersSent) error(res, e.status || 503, e.status === 404 ? "tts_job_not_found" : "tts_unavailable");
      else res.destroy();
    }
  };
  endpoints.post(
    "/jobs",
    route(async (req, res) => {
      const body = req.body || {};
      const input = typeof body.input === "string" ? body.input.trim() : "";
      const voice = String(body.voice || "diem_trinh");
      const speed = Number(body.speed ?? 1);
      const response_format = String(body.response_format || "mp3");
      if (!owner(req)) return error(res, 401, "tts_unauthorized");
      if (
        !input ||
        input.length > 200000 ||
        !/^[a-z_]{3,30}$/.test(voice) ||
        !Number.isFinite(speed) ||
        speed < 0.65 ||
        speed > 1.5 ||
        !["mp3", "wav"].includes(response_format)
      )
        return error(res, 400, "tts_invalid_input");
      const response = await upstream("/v1/jobs", {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, voice, speed, response_format })
      });
      const data = await response.json();
      let row;
      try {
        row = await Job.create({
          owner: owner(req),
          providerId: data.id,
          revision: data.revision,
          status: data.status,
          completedChunks: data.completedChunks,
          totalChunks: data.totalChunks,
          progress: data.progress,
          response_format,
          expiresAt: new Date(data.expiresAt * 1000)
        });
      } catch (e) {
        // Compensate if the owner mapping cannot be persisted; cancelled files are reaped by TTL.
        await upstream("/v1/jobs/" + data.id + "/cancel", { method: "POST", signal: AbortSignal.timeout(15000) }).catch(
          () => {}
        );
        throw e;
      }
      emit(row);
      res.status(202).json({ status: true, code: 202, message: "successful", data: serialize(row) });
    })
  );
  endpoints.get(
    "/jobs",
    route(async (req, res) => {
      if (!owner(req)) return error(res, 401, "tts_unauthorized");
      const rows = await Job.find({ owner: owner(req), expiresAt: { $gt: new Date() } })
        .sort({ _id: -1 })
        .limit(50)
        .lean();
      res.json({ status: true, code: 200, message: "successful", data: rows.map(serialize) });
    })
  );
  endpoints.get(
    "/jobs/:id",
    route(async (req, res) => {
      const row = await owned(req);
      if (!row) return error(res, 404, "tts_job_not_found");
      res.json({ status: true, code: 200, message: "successful", data: serialize(await sync(row)) });
    })
  );
  for (const action of ["cancel", "resume"])
    endpoints.post(
      "/jobs/:id/" + action,
      route(async (req, res) => {
        const row = await owned(req);
        if (!row) return error(res, 404, "tts_job_not_found");
        res.json({ status: true, code: 200, message: "successful", data: serialize(await sync(row, action)) });
      })
    );
  endpoints.get(
    "/jobs/:id/audio",
    route(async (req, res) => {
      const row = await owned(req);
      if (!row) return error(res, 404, "tts_job_not_found");
      const controller = new AbortController();
      const close = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on("close", close);
      try {
        const response = await upstream("/v1/jobs/" + row.providerId + "/audio", {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(600000)])
        });
        res.set("Cache-Control", "private, no-store");
        res.set("Content-Disposition", 'attachment; filename="quangit-voice.' + row.response_format + '"');
        res.type(row.response_format === "mp3" ? "audio/mpeg" : "audio/wav");
        await pipeline(Readable.fromWeb(response.body), res, { signal: controller.signal });
      } finally {
        res.off("close", close);
      }
    })
  );
  let timer,
    busy = false,
    stopped = false;
  return {
    async init() {
      await Job.init();
      stopped = false;
      timer = host.services.cron.every(5, async () => {
        if (busy || stopped) return;
        busy = true;
        try {
          const rows = await Job.find({ status: { $in: ["queued", "running"] }, expiresAt: { $gt: new Date() } })
            .limit(32)
            .lean();
          for (const row of rows) {
            if (stopped) break;
            await sync(row).catch(() => {});
          }
        } finally {
          busy = false;
        }
      });
    },
    async stop() {
      stopped = true;
      if (timer) host.services.cron.clear(timer);
      const rows = await Job.find({ status: { $in: ["queued", "running"] }, expiresAt: { $gt: new Date() } }).lean();
      for (const row of rows)
        await upstream("/v1/jobs/" + row.providerId + "/cancel", {
          method: "POST",
          signal: AbortSignal.timeout(5000)
        }).catch(() => {});
    },
    async removeData() {
      const rows = await Job.find({ expiresAt: { $gt: new Date() } }).lean();
      for (const row of rows)
        await upstream("/v1/jobs/" + row.providerId + "/cancel", {
          method: "POST",
          signal: AbortSignal.timeout(15000)
        }).catch(() => {});
      await Job.deleteMany({});
    }
  };
};
