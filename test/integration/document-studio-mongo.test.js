const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose");
const templates = require("../../services/documentTemplates"),
  Config = require("../../models/Config"),
  Template = require("../../models/DocumentTemplate"),
  Audit = require("../../models/AuditLog"),
  config = require("../../services/config");
test(
  "full document drafts, atomic publication, variable escaping and CAS rollback",
  { skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required" },
  async () => {
    await mongoose.connect(process.env.MONGO_URI.replace(/app_ci$/, "app_ci_nc_documents"));
    const req = { user: { _id: new mongoose.Types.ObjectId(), role: "admin" }, get: () => "fixture" };
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Config.init(), Template.init(), Audit.init()]);
      await config.load();
      await assert.rejects(templates.get({ user: { role: "user" } }, "email:welcome"), { statusCode: 403 });
      const initial = await templates.get(req, "email:verification");
      const draft = {
        ...initial.draft,
        mode: "full",
        html: {
          vi: '<table><tr><td>{{name}} <a href="{{link}}">VI</a></td></tr></table>',
          en: '<h1>{{name}}</h1><a href="{{link}}">EN</a>'
        },
        css: "h1{color:#123456}"
      };
      const saved = await templates.mutate(req, "email:verification", "save", { revision: 0, draft });
      const limited = { ...req, user: { ...req.user, role: "user", permissions: { admin: ["email.write"] } } };
      await assert.rejects(
        templates.mutate(limited, "email:verification", "save", { revision: saved.revision, draft }),
        { statusCode: 403 }
      );
      assert.equal(
        (await templates.get(req, "email:verification")).revision,
        saved.revision,
        "code permission failure rolls the transaction back"
      );
      assert.equal(config.get("email_template_verification"), null);
      const create = Audit.create;
      Audit.create = async () => {
        throw Error("fault");
      };
      try {
        await assert.rejects(templates.mutate(req, "email:verification", "publish", { revision: saved.revision }), {
          statusCode: 503
        });
      } finally {
        Audit.create = create;
      }
      assert.equal((await templates.get(req, "email:verification")).published, null);
      const published = await templates.mutate(req, "email:verification", "publish", { revision: saved.revision });
      const rendered = require("../../services/emailTemplates").render("verification", {
        language: "en",
        name: "<img src=x onerror=alert(1)>",
        link: "https://example.com/x?a=1&b=2"
      });
      assert.match(rendered.html, /&lt;img/);
      assert.doesNotMatch(rendered.html, /<img src=x/);
      assert.match(rendered.html, />EN</);
      await assert.rejects(templates.mutate(req, "email:verification", "save", { revision: saved.revision, draft }), {
        statusCode: 409
      });
      const restored = await templates.mutate(req, "email:verification", "restore", {
        revision: published.revision,
        id: published.history[0].id
      });
      assert.notEqual(restored.draft.mode, "full");
      assert.equal((await templates.get(req, "email:verification")).published.mode, "full");
      for (const bad of [
        "<script>alert(1)</script>",
        "<img src=x onerror=alert(1)>",
        "<% process.exit() %>",
        "<iframe src=https://example.com></iframe>",
        '<a href="jav&#x61;script:alert(1)">unsafe</a>',
        '<a href="java&#10;script:alert(1)">unsafe</a>'
      ])
        assert.throws(() => templates.validate("email:welcome", { ...draft, html: { vi: bad, en: bad } }));
      assert.throws(() =>
        templates.validate("email:verification", { ...draft, html: { vi: "No link", en: "No link" } })
      );
      const pages = require("../../services/errorPages"),
        cfg = pages.validate({
          enabled: true,
          accent: "#123456",
          title: { vi: "Lỗi", en: "Error" },
          description: { vi: "Thử lại", en: "Retry" },
          mode: "full",
          html: { vi: "<h1>{{code}} {{title}}</h1>", en: "<h1>{{code}} {{title}}</h1>" },
          css: "h1{color:red}"
        });
      assert.match(pages.fullDocument(404, cfg, "en"), /404 Error/);
      const staticHtml = pages.staticDocument(503, cfg);
      assert.match(staticHtml, /503 Error/);
      assert.match(staticHtml, /503 Lỗi/);
      assert.match(staticHtml, /#en:target/);
      assert.doesNotMatch(staticHtml, /<script/);
      const original =
        '<!DOCTYPE html>\n<html lang="en"><head><!--[if mso]><style>.mso{color:red}</style><![endif]--><style>td { padding: 4px; }</style></head>\n<body><table role="presentation"><tbody><tr><td data-custom="kept">{{name}} <a href="{{link}}">Open</a></td></tr></tbody></table></body></html>';
      const full = templates.validate("email:verification", { ...draft, html: { vi: original, en: original } });
      assert.equal(
        full.html.en,
        original,
        "source editing preserves full HTML, whitespace and conditional email markup"
      );
      const editor = require("../../services/documentPreview").render("email:verification", full, "en", {
        editor: true
      });
      assert.match(editor.html, /\{\{name\}\}/);
      assert.match(editor.html, /\{\{link\}\}/);
      assert.doesNotMatch(editor.html, /https:\/\/example.com\/preview/);
      assert.throws(() =>
        require("../../services/documentHtml").validate('<div title="{{body}}">{{body}}</div>', "", ["body"])
      );
      assert.doesNotMatch(pages.fullDocument(404, cfg, "en", null, "<script>"), /<script>/);
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
