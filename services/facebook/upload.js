"use strict";
const assetUpload = require("../mcp/assetUpload");
const { ref } = require("../zaloBot/common");
const facebook = require("./delegation");
const { photoLimit } = require("./media");
const { stage } = require("./delivery");

const upload = assetUpload({
  channel: "facebook",
  profile: facebook,
  tool: "facebook_photo_upload",
  headerName: "x-facebook-reply-to",
  parse: value => ref.parse(value),
  prepare: (replyToMessageRef, user, client) => ({
    limit: photoLimit,
    stage: (base64, guard) => stage(client, { replyToMessageRef, base64 }, guard)
  })
});
module.exports = { upload };
