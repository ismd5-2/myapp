"use strict";

const Knowledge = require("../../models/SupportKnowledge");
const AppError = require("../appError");
const audit = require("../audit");
const { escape } = require("../documentHtml");
const richContent = require("./richContent");

const guides = [
  { id: "track-a-ticket", topic: "tickets", link: "/support/tickets/new", action: "new_ticket" },
  { id: "recover-account-access", topic: "account", link: "/support/access", action: "account_help" },
  { id: "find-product-access", topic: "purchases", link: "/shop", action: "shop" },
  { id: "attach-a-screenshot", topic: "tickets", link: "/support/tickets/new", action: "new_ticket" }
];
const answers = [
  { id: "ticket-replies", topic: "tickets", guide: "track-a-ticket" },
  { id: "ticket-images", topic: "tickets", guide: "attach-a-screenshot" },
  { id: "locked-out", topic: "account", guide: "recover-account-access" },
  { id: "missing-access", topic: "purchases", guide: "find-product-access" }
];
const topics = ["tickets", "account", "purchases"];
const content = {
  vi: {
    guides: [
      {
        title: "Gửi và theo dõi ticket",
        summary: "Cách bổ sung thông tin, đọc phản hồi và mở lại yêu cầu đã được giải quyết.",
        sections: [
          [
            "Gửi yêu cầu",
            "Mở Ticket mới, chọn danh mục và mô tả điều bạn cần hỗ trợ. Nếu bạn đang báo lỗi, hãy ghi lại các bước đã làm, kết quả mong đợi và thông báo lỗi nhìn thấy."
          ],
          [
            "Theo dõi trao đổi",
            "Mở Ticket của tôi rồi chọn tiêu đề để đọc phản hồi. Bạn có thể bổ sung thông tin hoặc ảnh ngay trong cuộc trao đổi."
          ],
          [
            "Mở lại yêu cầu",
            "Nếu vẫn gặp vấn đề sau khi ticket được đánh dấu Đã giải quyết, hãy chọn Mở lại trong trang chi tiết khi thao tác đó còn khả dụng."
          ]
        ]
      },
      {
        title: "Nhận trợ giúp khi không đăng nhập được",
        summary: "Dùng email để liên hệ hỗ trợ khi bạn không thể vào tài khoản.",
        sections: [
          [
            "Thử khôi phục đăng nhập",
            "Nếu bạn vẫn nhận được email ở địa chỉ dùng để đăng nhập, hãy thử Quên mật khẩu trên trang đăng nhập."
          ],
          [
            "Yêu cầu liên kết hỗ trợ",
            "Chọn Không đăng nhập được?, rồi nhập email để nhận liên kết. Nếu đã có mã ticket, hãy nhập mã đó để tiếp tục đúng yêu cầu."
          ],
          [
            "Xác minh và tiếp tục",
            "Mở liên kết nhận được và xác minh để gửi yêu cầu mới hoặc vào ticket đã xác thực. Hãy dùng lại trang hỗ trợ để yêu cầu liên kết mới khi liên kết hết hạn."
          ]
        ]
      },
      {
        title: "Kiểm tra quyền sử dụng sản phẩm",
        summary: "Tìm quyền đang hoạt động, mã sản phẩm và thời hạn nếu có.",
        sections: [
          [
            "Đăng nhập bằng tài khoản đã mua",
            "Dùng đúng tài khoản đã đặt hàng để đối chiếu thông tin giao dịch và mã sản phẩm."
          ],
          [
            "Đối chiếu giao dịch",
            "Mở Cửa hàng để kiểm tra đơn đã mua. Nếu cần liên hệ hỗ trợ, hãy ghi lại mã đơn và mã sản phẩm."
          ],
          [
            "Báo vấn đề với quyền sử dụng",
            "Nếu giao dịch đã hoàn tất nhưng quyền mong đợi chưa xuất hiện, hãy gửi ticket kèm mã đơn để đội hỗ trợ kiểm tra."
          ]
        ]
      },
      {
        title: "Đính kèm ảnh chụp màn hình",
        summary: "Thêm ảnh vào ticket mới hoặc phản hồi và kiểm tra lại ảnh trước khi gửi.",
        sections: [
          [
            "Chọn ảnh",
            "Kéo ảnh vào vùng đính kèm hoặc dùng nút Chọn ảnh. Mỗi lần gửi hỗ trợ tối đa 5 ảnh JPEG, PNG hoặc WebP, mỗi ảnh không quá 10 MB."
          ],
          [
            "Chọn phần ảnh cần chia sẻ",
            "Ưu tiên ảnh thể hiện thông báo lỗi và đủ ngữ cảnh. Che mật khẩu, mã xác minh và thông tin riêng tư trước khi tải lên."
          ],
          [
            "Kiểm tra trước khi gửi",
            "Dùng ảnh xem trước để chọn đúng tệp. Bạn có thể gỡ từng ảnh và thay bằng ảnh khác trước khi gửi ticket hoặc phản hồi."
          ]
        ]
      }
    ],
    answers: [
      [
        "Xem phản hồi của đội hỗ trợ ở đâu?",
        "Vào Ticket của tôi, chọn tiêu đề yêu cầu rồi xem phần Trao đổi. Các phản hồi của đội hỗ trợ cũng được thông báo qua email."
      ],
      [
        "Ticket hỗ trợ những loại ảnh nào?",
        "Mỗi lần gửi có thể đính kèm tối đa 5 ảnh JPEG, PNG hoặc WebP. Mỗi ảnh tối đa 10 MB."
      ],
      [
        "Tôi có thể gửi yêu cầu khi bị khóa đăng nhập không?",
        "Có. Mở Không đăng nhập được? để nhận liên kết xác minh qua email và tạo yêu cầu hoặc mở lại ticket đã xác minh."
      ],
      [
        "Vì sao tôi chưa thấy quyền sử dụng đã mua?",
        "Hãy kiểm tra đúng tài khoản, đơn hàng và thời hạn. Nếu đơn đã hoàn tất, gửi mã đơn trong ticket để đội hỗ trợ kiểm tra."
      ]
    ]
  },
  en: {
    guides: [
      {
        title: "Create and track a ticket",
        summary: "Add context, read replies and reopen a resolved request.",
        sections: [
          [
            "Send a request",
            "Open New ticket, choose a category and explain what you need help with. For a problem report, include the steps you took, the expected result and the error message you saw."
          ],
          [
            "Follow the conversation",
            "Open My tickets and select a subject to read replies. You can add information or images directly in the conversation."
          ],
          [
            "Reopen a request",
            "If the problem continues after the ticket is marked Resolved, open the ticket and select Reopen when the action is available."
          ]
        ]
      },
      {
        title: "Get help when you cannot sign in",
        summary: "Use email to contact support when you cannot access your account.",
        sections: [
          [
            "Try account recovery",
            "If you can receive email at your sign-in address, try the Forgot password option on the sign-in page."
          ],
          [
            "Request a support link",
            "Choose Can't sign in? and enter your email to receive a link. Enter an existing ticket code if you need to continue that request."
          ],
          [
            "Verify and continue",
            "Open the email link and verify it to send a new request or open the verified ticket. Use the support page to request a fresh link after it expires."
          ]
        ]
      },
      {
        title: "Find access to a product",
        summary: "Review active access, product codes and expiration dates where applicable.",
        sections: [
          [
            "Sign in with the account used for the purchase",
            "Use the account that placed the order to check the transaction details and the product code."
          ],
          [
            "Check your purchase",
            "Open the shop to review your order. If you need to contact support, have the order reference and product code ready."
          ],
          [
            "Report an access issue",
            "If the order is complete and the expected access is still missing, send a ticket with the order reference so support can look into it."
          ]
        ]
      },
      {
        title: "Attach a screenshot",
        summary: "Add images to new requests or replies and review them before sending.",
        sections: [
          [
            "Choose images",
            "Drop images onto the attachment area or choose images from your device. Each message accepts up to five JPEG, PNG or WebP images, up to 10 MB each."
          ],
          [
            "Include the relevant area",
            "Keep the error and enough context visible. Cover passwords, verification codes and personal information before uploading."
          ],
          [
            "Review before sending",
            "Check the previews. You can remove and replace individual images before submitting the request or reply."
          ]
        ]
      }
    ],
    answers: [
      [
        "Where can I see a reply from support?",
        "Open My tickets, select a subject and check the conversation. You also receive an email when support replies."
      ],
      [
        "Which images can I attach?",
        "You can attach up to five JPEG, PNG or WebP images per message. The limit is 10 MB per image."
      ],
      [
        "Can I submit a request if I cannot sign in?",
        "Yes. Open Can't sign in? to get an email verification link and create a request or open an existing verified ticket."
      ],
      [
        "What should I do if I cannot access a purchase?",
        "Check the account, order and expiry date. If the order is complete, send the order reference in a ticket so support can investigate."
      ]
    ]
  }
};

function normalize(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase();
}

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const key = (kind, slug) => kind + ":" + slug;
const validSlug = slug => typeof slug === "string" && slug.length <= 64 && slugPattern.test(slug);
const validKind = kind => kind === "guide" || kind === "faq";
const languages = ["vi", "en"];
const defaults = new Map();

for (const [kind, rows] of [
  ["guide", guides],
  ["faq", answers]
]) {
  rows.forEach((item, index) => {
    const entry = { slug: item.id, kind, topic: item.topic, guide: item.guide, revision: 0 };
    for (const lang of languages) {
      if (kind === "guide") {
        const { title, summary, sections } = content[lang].guides[index];
        const html = sections
          .map(([heading, text]) => "<h2>" + escape(heading) + "</h2><p>" + escape(text) + "</p>")
          .join("");
        entry[lang] = { title, summary, html };
      } else {
        const [title, text] = content[lang].answers[index];
        entry[lang] = { title, html: "<p>" + escape(text) + "</p>" };
      }
    }
    defaults.set(key(kind, item.id), entry);
  });
}

function missing() {
  throw new AppError(404, "help_center.not_found");
}

async function entries(kind) {
  const merged = new Map([...defaults].filter(([, item]) => !kind || item.kind === kind));
  for (const row of await Knowledge.find(kind ? { kind } : {})
    .sort({ createdAt: 1, _id: 1 })
    .lean()) {
    if (row.deleted) merged.delete(row._id);
    else merged.set(row._id, row);
  }
  return [...merged.values()];
}

function localized(row, lang) {
  return row[lang === "en" ? "en" : "vi"] || row.vi || row.en;
}

async function center(lang, params = {}) {
  const search = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const topic = topics.includes(params.topic) ? params.topic : "";
  const needle = normalize(search);
  const rows = await entries();
  const availableGuides = new Set(rows.filter(row => row.kind === "guide").map(row => row.slug));
  const articles = [];
  const faq = [];
  for (const row of rows) {
    if (topic && row.topic !== topic) continue;
    const copy = localized(row, lang);
    if (needle && !normalize([copy.title, copy.summary, richContent.plain(copy.html)].join(" ")).includes(needle))
      continue;
    if (row.kind === "guide") {
      const { link, action } = guides.find(guide => guide.id === row.slug) || {};
      articles.push({ id: row.slug, topic: row.topic, link, action, ...copy });
    } else {
      faq.push({ id: row.slug, topic: row.topic, guide: availableGuides.has(row.guide) ? row.guide : null, ...copy });
    }
  }
  return { topics, topic, search, articles, faq };
}

async function list(kind, lang) {
  if (!validKind(kind)) missing();
  return {
    topics,
    items: (await entries(kind)).map(row => ({
      slug: row.slug,
      topic: row.topic,
      revision: row.revision,
      title: localized(row, lang).title
    }))
  };
}

async function read(kind, slug) {
  if (!validKind(kind) || !validSlug(slug)) missing();
  const id = key(kind, slug);
  const row = (await Knowledge.findById(id).lean()) || defaults.get(id);
  if (!row || row.deleted) missing();
  return { kind, slug, topic: row.topic, guide: row.guide, revision: row.revision, vi: row.vi, en: row.en };
}

function copy(value, kind) {
  if (value === undefined || value === null) return undefined;
  const { title, html, summary } = value;
  if (
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 160 ||
    (kind === "guide" && (typeof summary !== "string" || !summary.trim() || summary.length > 320))
  )
    throw new AppError(400, "errors.validation");
  return {
    title: title.trim(),
    ...(kind === "guide" ? { summary: summary.trim() } : {}),
    html: richContent.clean(html, { full: true, knowledge: true }).html
  };
}

async function change(req, kind, slug, input, method) {
  if (!validKind(kind) || !validSlug(slug)) throw new AppError(400, "errors.validation");
  const create = method === "create";
  const remove = method === "delete";
  const id = key(kind, slug);
  const update = remove
    ? { deleted: true }
    : {
        deleted: false,
        topic: input.topic,
        guide: kind === "faq" ? input.guide || undefined : undefined,
        vi: copy(input.vi, kind),
        en: copy(input.en, kind)
      };
  if (
    !remove &&
    (!topics.includes(update.topic) ||
      (!update.vi && !update.en) ||
      (update.guide !== undefined && !validSlug(update.guide)))
  )
    throw new AppError(400, "errors.validation");
  try {
    return await audit.transaction(
      req,
      { action: "support.knowledge." + method, resource: "support", target: id },
      async ({ session }) => {
        const item = await Knowledge.findById(id).session(session);
        const current = item || defaults.get(id);
        if (!create && (!current || current.deleted)) missing();
        if (create ? current && !current.deleted : current.revision !== input.revision)
          throw new AppError(409, "support.updated");
        const revision = (current?.revision ?? 0) + 1;
        const record = item || new Knowledge({ _id: id, kind, slug });
        record.set({ topic: undefined, guide: undefined, vi: undefined, en: undefined, ...update, revision });
        await record.save({ session });
        return { slug, revision };
      }
    );
  } catch (error) {
    if (error.code === 11000 || error.name === "VersionError") throw new AppError(409, "support.updated");
    throw error;
  }
}

module.exports = { center, list, read, change, normalize };
