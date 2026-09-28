/**
 * Router trả về mảnh HTML (section/modal) cho giao diện AJAX.
 * Tên view được tra trong registry cố định ở services/fragments.js thay vì nối chuỗi
 * đường dẫn từ input người dùng -> không thể path traversal.
 */
const express = require("express");
const fragments = require("../services/fragments");

const router = express.Router();

function fragmentParams(req) {
  return {
    type: req.params.type || req.query.type || req.body?.type,
    action: req.params.action || req.query.action || req.body?.action
  };
}

router.get("/section/:type/:action", async (req, res, next) => {
  try {
    const { type, action } = fragmentParams(req);
    return res.apiSuccess(await fragments.section(req, type, action));
  } catch (error) {
    next(error);
  }
});

router.get("/modal/:type/:action", async (req, res, next) => {
  try {
    const { type, action } = fragmentParams(req);
    return res.apiSuccess(await fragments.modal(req, type, action));
  } catch (error) {
    next(error);
  }
});

// Compatibility endpoints for the old App.loadHtml/App.loadModal API.
router.post("/section", async (req, res, next) => {
  try {
    const { type, action } = fragmentParams(req);
    return res.apiSuccess(await fragments.section(req, type, action));
  } catch (error) {
    next(error);
  }
});

router.post("/modal", async (req, res, next) => {
  try {
    const { type, action } = fragmentParams(req);
    return res.apiSuccess(await fragments.modal(req, type, action));
  } catch (error) {
    next(error);
  }
});

module.exports = router;
