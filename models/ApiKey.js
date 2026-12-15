/**
 * API key của người dùng. Chỉ lưu hash của key; `prefix` dùng để hiển thị
 * cho người dùng nhận diện key nào là key nào.
 */
const mongoose = require("mongoose");

const apiKeySchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    name: {
      type: String,
      default: "Default API Key",
      trim: true,
      maxlength: 100
    },
    prefix: {
      type: String,
      required: true,
      index: true
    },
    keyHash: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    fcm: {
      type: new mongoose.Schema(
        {
          projectId: String,
          appId: String,
          bindingHash: String,
          tokenHash: String,
          encrypted: String,
          registeredAt: Date,
          blocked: Boolean,
          testAt: Date,
          testId: String
        },
        { _id: false }
      ),
      select: false
    },
    scopes: { type: [String], default: ["profile.read"] },
    active: {
      type: Boolean,
      default: true,
      index: true
    },
    rateLimit: { type: Number, default: 120, min: 1, max: 10000 },
    rotatedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    lastUsedAt: {
      type: Date,
      default: null
    },
    expiresAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

apiKeySchema.index(
  { "fcm.tokenHash": 1 },
  { unique: true, partialFilterExpression: { "fcm.tokenHash": { $type: "string" } } }
);
apiKeySchema.index({ user: 1, active: 1 });

module.exports = mongoose.model("ApiKey", apiKeySchema);
