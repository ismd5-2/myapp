/**
 * Router quản trị cấu hình động: /api/admin/configs/*
 *
 * Mọi endpoint yêu cầu đăng nhập + quyền admin.
 *
 * Quy tắc bảo mật áp dụng cho toàn bộ router:
 *   1. Giá trị của key nhạy cảm (mật khẩu, token, api key...) không bao giờ được trả về
 *      dạng plaintext — chỉ trả `value: ""` kèm cờ `masked`/`hasValue`.
 *   2. Key nhạy cảm không được phép đánh dấu `public: true`, vì cấu hình public
 *      được phát ra ngoài qua GET /api/system/config cho cả khách chưa đăng nhập.
 *   3. Khi cập nhật key nhạy cảm mà client gửi chuỗi rỗng (tức là gửi lại giá trị đã bị
 *      che), giá trị cũ được giữ nguyên thay vì bị xoá trắng.
 */
const express = require("express");

const Config = require("../models/Config");
const configService = require("../services/config");
const audit = require("../services/audit");
const validation = require("../services/validation");
const AppError = require("../services/appError");

const authMiddleware = require("../middleware/auth");
const adminMiddleware = require("../middleware/admin");

const router = express.Router();
router.use(authMiddleware, adminMiddleware);
router.use("/center", require("./configCenter"));

const allowedTypes = configService.ALLOWED_TYPES;
const state = item => ({
  key: item.key,
  value: item.value,
  type: item.type,
  description: item.description,
  public: item.public
});

/** Đọc và kiểm tra tên key từ URL (chặn key rỗng / quá dài). */
function readKeyParam(req) {
  const key = validation.text(req.params.key, { min: 1, max: 200 });
  if (!key) throw new AppError(400, "config.key_required");
  return key;
}

/** Chặn việc công khai một cấu hình chứa bí mật. */
function assertPublicAllowed(key, isPublic) {
  if (isPublic && configService.isSensitiveKey(key)) {
    throw new AppError(400, "config.sensitive_not_public");
  }
}

// GET /api/admin/configs — Cursor paging cho UI; legacy array nếu không có tham số.
router.get("/", async (req, res, next) => {
  try {
    if (req.query.limit === undefined && req.query.cursor === undefined) {
      const configs = await Config.find({}).sort({ key: 1 }).lean();
      return res.apiSuccess(configs.map(configService.maskConfig));
    }
    const limit = req.query.limit === undefined ? 10 : validation.integer(req.query.limit, { min: 1, max: 100 });
    if (limit === null) throw new AppError(400, "errors.validation");
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== "string" || !cursor || cursor.length > 200))
      throw new AppError(400, "errors.validation");
    const items = await Config.find(cursor ? { key: { $gt: cursor } } : {})
      .sort({ key: 1 })
      .limit(limit + 1)
      .lean();
    const page = items.slice(0, limit);
    return res.apiSuccess({
      items: page.map(configService.maskConfig),
      nextCursor: items.length > limit ? page[page.length - 1].key : null
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/admin/configs/:key — chi tiết một cấu hình (bí mật đã được che).
router.get("/:key", async (req, res, next) => {
  try {
    const config = await Config.findOne({ key: readKeyParam(req) }).lean();
    if (!config) return res.apiError(404, "config.not_found");
    return res.apiSuccess(configService.maskConfig(config));
  } catch (error) {
    next(error);
  }
});

// Legacy URLs share the same schema, CAS, audit transaction and encrypted history as Config Center.
router.use(require("../middleware/recentAuth"));
const center = require("../services/configCenter");
async function change(req, res, operation, create = false) {
  const key = create ? validation.text(req.body?.key, { min: 1, max: 200 }) : readKeyParam(req);
  const old = await Config.findOne({ key }).lean();
  if (create && old) throw new AppError(409, "config.already_exists");
  if (!create && !old) throw new AppError(404, "config.not_found");
  const input = {
    ...old,
    ...req.body,
    key,
    operation,
    revision: req.body?.revision ?? (create ? 0 : null),
    secretAction:
      req.body?.secretAction || (configService.isSensitiveKey(key) && req.body?.value === "" ? "keep" : "replace")
  };
  const plan = await center.preview(req, { changes: [input] });
  await center.apply(req, plan.id, { confirmed: true, note: "Legacy configuration API" });
  const row = await Config.findOne({ key }).lean();
  return res.apiSuccess(row ? configService.maskConfig(row) : null, create ? 201 : 200);
}
router.post("/", (req, res) => change(req, res, "set", true));
router.put("/:key", (req, res) => change(req, res, "set"));
router.delete("/:key", (req, res) => change(req, res, "delete"));
module.exports = router;
