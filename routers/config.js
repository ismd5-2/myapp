const express = require("express");

const Config = require("../models/Config");
const configService = require("../services/config");
const audit = require("../services/audit");

const authMiddleware =
  require("../middleware/auth");

const adminMiddleware =
  require("../middleware/admin");

const router = express.Router();

const allowedTypes = configService.ALLOWED_TYPES;


// ========================================
// GET ALL CONFIGS
// ========================================

router.get(
  "/",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const configs =
        await Config
          .find({})
          .sort({ key: 1 })
          .lean();

      return res.apiSuccess(
        configs
      );

    } catch (error) {

      next(error);

    }

  }
);


// ========================================
// GET ONE CONFIG
// ========================================

router.get(
  "/:key",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const config =
        await Config.findOne({
          key: req.params.key
        }).lean();


      if (!config) {

        return res.apiError(
          404,
          "config.not_found"
        );

      }


      return res.apiSuccess(
        config
      );

    } catch (error) {

      next(error);

    }

  }
);


// ========================================
// CREATE CONFIG
// ========================================

router.post(
  "/",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const {
        key,
        value,
        type = "string",
        description = "",
        public: isPublic = false
      } = req.body;


      if (!key) {

        return res.apiError(
          400,
          "config.key_required"
        );

      }


      if (
        !allowedTypes.includes(type)
      ) {

        return res.apiError(
          400,
          "config.invalid_type"
        );

      }


      const exists =
        await Config.findOne({
          key
        });


      if (exists) {

        return res.apiError(
          409,
          "config.already_exists"
        );

      }


      const config =
        await configService.set(
          key,
          value,
          type,
          description,
          isPublic
        );


      await audit.record(req, { action: "config.create", resource: "config", target: config.key, metadata: { type: config.type, public: config.public } });

      return res.apiSuccess(
        config,
        201
      );

    } catch (error) {

      next(error);

    }

  }
);


// ========================================
// UPDATE CONFIG
// ========================================

router.put(
  "/:key",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const {
        value,
        type,
        description,
        public: isPublic
      } = req.body;


      const config =
        await Config.findOne({
          key: req.params.key
        });


      if (!config) {

        return res.apiError(
          404,
          "config.not_found"
        );

      }


      const nextType =
        type !== undefined
          ? type
          : config.type;

      if (!allowedTypes.includes(nextType)) {
        return res.apiError(400, "config.invalid_type");
      }

      if (value !== undefined || type !== undefined) {
        config.value = configService.normalizeValue(
          value !== undefined ? value : config.value,
          nextType
        );
        config.type = nextType;
      }

      if (description !== undefined) {
        config.description =
          description;
      }

      if (isPublic !== undefined) {
        config.public =
          Boolean(isPublic);
      }


      await config.save();


      await configService.refresh();
      await audit.record(req, { action: "config.update", resource: "config", target: config.key, metadata: { type: config.type, public: config.public } });


      return res.apiSuccess(
        config
      );

    } catch (error) {

      next(error);

    }

  }
);


// ========================================
// DELETE CONFIG
// ========================================

router.delete(
  "/:key",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const result =
        await Config.deleteOne({
          key: req.params.key
        });


      if (
        result.deletedCount === 0
      ) {

        return res.apiError(
          404,
          "config.not_found"
        );

      }


      await configService.refresh();
      await audit.record(req, { action: "config.delete", resource: "config", target: req.params.key });


      return res.apiSuccess(
        null,
        200
      );

    } catch (error) {

      next(error);

    }

  }
);


module.exports = router;