"use strict";
const assetUpload = require("./assetUpload");
const profiles = require("../zaloBot/profiles");
const limits = require("./attachmentLimits");
const mediaTools = require("../zaloBot/mediaTools");
const { forChannels } = require("../zaloBot/channels");
const { sensitive } = require("../zaloBot/common");
module.exports = forChannels(({ channel, select }) => {
  const profile = select(profiles),
    tools = select(mediaTools);
  const tool = channel + "_asset_upload";
  const headerName = "x-" + channel + "-meta";
  const metadata = tools.specs[tool][0]
    .omit({ url: true, base64: true, sticker: true })
    .refine(input => input.format !== "sticker" && !sensitive.test(input.alias))
    .refine(input => !input.fileName || input.fileName.toLowerCase().endsWith("." + input.format));
  const upload = assetUpload({
    channel,
    profile,
    tool,
    headerName,
    parse(header) {
      return metadata.parse(limits.metadata(header));
    },
    async prepare(input, user, client) {
      const resolved = await profile.resolve(user, client);
      const p = input.groupRef
        ? resolved?.snapshot.groups.find(g => g.groupRef === input.groupRef)?.policy
        : resolved?.snapshot.privatePolicy;
      if (
        !p?.upload ||
        p.stopped ||
        !p.types.includes(input.format) ||
        !(input.replyToMessageRef ? p.allowReply : input.groupRef && p.allowInitiate)
      )
        return null;
      return {
        stage: (base64, guard) => tools.run(tool, { ...input, base64 }, client, resolved, guard, true)
      };
    }
  });
  return { upload };
});
