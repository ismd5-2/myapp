const express = require("express");
const middleware = require("../middleware");
const notifications = require("../services/notification");
const router = express.Router();
router.use(middleware.auth);
router.get("/", async (req,res,next)=>{ try { return res.apiSuccess(await notifications.list(req.user._id, req.lang, { limit:req.query.limit, unreadOnly:req.query.unread === "1" })); } catch(e){ next(e); } });
router.patch("/:id/read", async (req,res,next)=>{ try { const item=await notifications.markRead(req.user._id, req.params.id); if(!item) return res.apiError(404,"notifications.not_found"); return res.apiSuccess(null,200,"notifications.marked_read"); } catch(e){ next(e); } });
router.post("/read-all", async (req,res,next)=>{ try { await notifications.markAllRead(req.user._id); return res.apiSuccess(null,200,"notifications.all_read"); } catch(e){ next(e); } });
module.exports=router;
