"use strict";
const assetUpload = require("../mcp/assetUpload");
const limits = require("../mcp/attachmentLimits");
const { ref, z } = require("../zaloBot/common");
const facebook = require("./delegation");
const { stage } = require("./delivery");
const { fileName } = require("../zaloBot/media");
const metadata = z.strictObject({
  replyToMessageRef: ref,
  format: z.enum(["jpg", "png", "webp"]),
  fileName: fileName.optional()
});
const upload = assetUpload({
  channel: "facebook",
  profile: facebook,
  tool: "facebook_photo_upload",
  headerName: "x-facebook-reply-to",
  parse: (value, common) => (common ? metadata.parse(limits.metadata(value)) : { replyToMessageRef: ref.parse(value) }),
  prepare: (input, user, client) => ({
    stage: (base64, guard) => stage(client, { ...input, base64 }, guard, true)
  })
});
module.exports = { upload };
