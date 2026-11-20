"use strict";

const express = require("express");
const middleware = require("../middleware");
const AppError = require("../services/appError");
const { page } = require("../services/view");
const knowledge = require("../services/support/knowledge");
const commerce = require("../services/commerce");

const router = express.Router();
const ticketId = /^[a-f0-9]{24}$/i;
const guideId = /^[a-z0-9-]{1,64}$/;

function privatePage(_req, res, next) {
  res.set("Cache-Control", "private, no-store");
  next();
}

function render(section, getData) {
  return page(
    "support/center",
    req => req.t("help_center." + section),
    async req => ({ helpSection: section, ...(getData ? await getData(req) : {}) })
  );
}

router.get(
  "/",
  (req, res, next) => {
    const code = req.query.ticket;
    if (typeof code === "string" && ticketId.test(code))
      return res.redirect(302, "/support/tickets/" + code.toLowerCase());
    return next();
  },
  render("overview", req => ({ help: knowledge.center(req.lang) }))
);

router.get(
  "/tickets",
  middleware.pageAuth,
  privatePage,
  page("support/content", req => req.t("support.my_tickets"), { supportMode: "user" })
);
router.get(
  "/tickets/new",
  middleware.pageAuth,
  privatePage,
  page("support/content", req => req.t("support.new_ticket"), { supportMode: "user", supportStart: "new" })
);
router.get(
  "/tickets/:ticket",
  middleware.pageAuth,
  privatePage,
  page(
    "support/content",
    req => req.t("support.ticket_details"),
    req => {
      if (!ticketId.test(req.params.ticket)) throw new AppError(404, "support.not_found");
      return { supportMode: "user", supportTicket: req.params.ticket.toLowerCase() };
    }
  )
);

router.get(
  "/guides",
  render("guides", req => ({ help: knowledge.center(req.lang, req.query) }))
);
router.get(
  "/guides/:guide",
  render("article", req => {
    if (!guideId.test(req.params.guide)) throw new AppError(404, "help_center.not_found");
    const help = knowledge.center(req.lang);
    const article = help.articles.find(item => item.id === req.params.guide);
    if (!article) throw new AppError(404, "help_center.not_found");
    const related = help.articles.filter(item => item.id !== article.id);
    related.sort((left, right) => Number(right.topic === article.topic) - Number(left.topic === article.topic));
    return { article, related: related.slice(0, 3) };
  })
);
router.get(
  "/faq",
  render("faq", req => ({ help: knowledge.center(req.lang, req.query) }))
);
router.get(
  "/licenses",
  middleware.pageAuth,
  privatePage,
  render("licenses", async req => ({
    licenses: await commerce.entitlements({
      user: req.user,
      query: { limit: 12, ...(req.query.cursor === undefined ? {} : { cursor: req.query.cursor }) }
    }),
    viewingLater: req.query.cursor !== undefined
  }))
);
router.get("/contact", render("contact"));
router.get(
  "/access",
  (_req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
    next();
  },
  page("support/content", req => req.t("support.guest_title"), { supportMode: "guest" })
);

module.exports = router;
