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

// POST /api/admin/configs — tạo cấu hình mới.
router.post("/", async (req, res, next) => {
  try {
    const { value, type = "string", description = "", public: isPublic = false } = req.body || {};
    const key = validation.text(req.body?.key, { min: 1, max: 200 });

    if (!key) return res.apiError(400, "config.key_required");
    if (!allowedTypes.includes(type)) return res.apiError(400, "config.invalid_type");
    assertPublicAllowed(key, isPublic === true);

    if (await Config.exists({ key })) return res.apiError(409, "config.already_exists");

    const config = await configService.set(key, value, type, description, isPublic === true);

    await audit.record(req, {
      action: "config.create",
      resource: "config",
      target: config.key,
      before: null,
      after: state(config),
      metadata: { type: config.type, public: config.public }
    });

    return res.apiSuccess(configService.maskConfig(config.toObject ? config.toObject() : config), 201);
  } catch (error) {
    next(error);
  }
});

// PUT /api/admin/configs/:key — cập nhật giá trị / kiểu / mô tả / cờ public.
router.put("/:key", async (req, res, next) => {
  try {
    const key = readKeyParam(req);
    if (/^language_(?:[a-z]{2}|keys)$/.test(key)) throw new AppError(400, "languages.invalid");
    const { value, type, description, public: isPublic } = req.body || {};

    const config = await Config.findOne({ key });
    if (!config) return res.apiError(404, "config.not_found");

    const before = state(config);
    const nextType = type !== undefined ? type : config.type;
    if (!allowedTypes.includes(nextType)) return res.apiError(400, "config.invalid_type");

    const nextPublic = isPublic !== undefined ? Boolean(isPublic) : config.public;
    assertPublicAllowed(key, nextPublic);

    // Giao diện admin nhận về giá trị bí mật đã bị che (""), nên nếu người dùng không
    // nhập gì mới thì phải giữ nguyên bí mật cũ thay vì ghi đè bằng chuỗi rỗng.
    const keepExistingSecret = configService.isSensitiveKey(key) && value === "";

    if ((value !== undefined || type !== undefined) && !keepExistingSecret) {
      config.value = configService.normalizeValue(value !== undefined ? value : config.value, nextType);
      config.type = nextType;
    } else if (type !== undefined) {
      config.type = nextType;
    }

    if (description !== undefined) config.description = String(description).slice(0, 500);
    if (isPublic !== undefined) config.public = nextPublic;

    await config.save();
    await configService.refresh();

    await audit.record(req, {
      action: "config.update",
      resource: "config",
      target: config.key,
      before,
      after: state(config),
      metadata: { type: config.type, public: config.public }
    });

    return res.apiSuccess(configService.maskConfig(config.toObject()));
  } catch (error) {
    next(error);
  }
});

// DELETE /api/admin/configs/:key — xoá cấu hình.
router.delete("/:key", async (req, res, next) => {
  try {
    const key = readKeyParam(req);
    const before = await Config.findOneAndDelete({ key }).lean();
    if (!before) return res.apiError(404, "config.not_found");

    await configService.refresh();
    await audit.record(req, {
      action: "config.delete",
      resource: "config",
      target: key,
      before: state(before),
      after: null
    });

    return res.apiSuccess(null, 200);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
