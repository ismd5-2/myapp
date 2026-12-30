"use strict";
const assetUpload = require("./assetUpload");
const profiles = require("../zaloBot/profiles");
const media = require("../zaloBot/media");
const mediaTools = require("../zaloBot/mediaTools");
const { forChannels } = require("../zaloBot/channels");
module.exports = forChannels(({ channel, select }) => {
  const profile = select(profiles),
    tools = select(mediaTools);
  const tool = channel + "_asset_upload";
  const headerName = "x-" + channel + "-meta";
  const metadata = tools.specs[tool][0].omit({ url: true, base64: true, sticker: true });
  const upload = assetUpload({
    channel,
    profile,
    tool,
    headerName,
    parse(header) {
      if (!/^[a-zA-Z0-9_-]{1,1800}$/.test(header)) throw Error();
      return metadata.parse(JSON.parse(Buffer.from(header, "base64url").toString()));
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
        input.format === "sticker" ||
        !(input.replyToMessageRef ? p.allowReply : input.groupRef && p.allowInitiate)
      )
        return null;
      return {
        limit: media.limit(input.format),
        stage: (base64, guard) => tools.run(tool, { ...input, base64 }, client, resolved, guard)
      };
    }
  });
  return { upload };
});
