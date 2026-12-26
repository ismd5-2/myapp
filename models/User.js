/**
 * Người dùng hệ thống.
 * Các field bí mật (passwordHash, secret 2FA, mã khôi phục, activeSessionId) đều đặt
 * `select: false` để không vô tình lọt ra ngoài, và được xoá thêm một lần nữa trong
 * transform toJSON cũng như trong services/user.js#createSafeUser.
 */
const mongoose = require("mongoose");

const notificationChannelSchema = new mongoose.Schema(
  {
    inApp: { type: Boolean, default: undefined },
    email: { type: Boolean, default: undefined },
    push: { type: Boolean, default: undefined }
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    username: {
      type: String,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 100,
      sparse: true,
      unique: true
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 200
    },
    loginMethodLease: { token: { type: String, select: false }, until: { type: Date, select: false } },
    passwordSet: { type: Boolean, default: true },
    passwordHash: {
      type: String,
      required: true,
      select: false
    },
    telegram: {
      chatId: { type: String, select: false },
      username: { type: String, default: "", maxlength: 64 },
      linkedAt: Date
    },
    passkeyUserHandle: { type: String, select: false },
    firstName: {
      type: String,
      default: "",
      trim: true,
      maxlength: 100
    },
    lastName: {
      type: String,
      default: "",
      trim: true,
      maxlength: 100
    },
    avatar: {
      type: String,
      default: "",
      maxlength: 500
    },
    role: {
      type: String,
      enum: ["admin", "moderator", "user"],
      default: "user",
      index: true
    },
    status: {
      type: String,
      enum: ["active", "disabled", "banned"],
      default: "active",
      index: true
    },
    active: {
      type: Boolean,
      default: true
    },
    archivedAt: { type: Date, default: null },
    permissions: {
      admin: { type: [String], default: [] },
      roles: { type: [String], default: [] },
      login: {
        type: Boolean,
        default: true
      }
    },
    loginHistory: {
      type: [
        {
          _id: false,
          sessionId: mongoose.Schema.Types.ObjectId,
          ip: String,
          deviceHints: { model: String, platformVersion: String },
          userAgent: String,
          createdAt: Date
        }
      ],
      default: [],
      select: false
    },
    settings: {
      loginAlerts: { type: Boolean, default: true },
      loginApproval: { type: Boolean, default: false },
      notification: {
        type: Boolean,
        default: true
      },
      notificationPreferences: {
        account: { type: notificationChannelSchema, default: undefined },
        system: { type: notificationChannelSchema, default: undefined },
        messages: { type: notificationChannelSchema, default: undefined },
        addons: { type: notificationChannelSchema, default: undefined }
      },
      privateMessage: {
        type: Boolean,
        default: true
      },
      f2a: {
        active: {
          type: Boolean,
          default: false
        },
        secret: {
          type: String,
          default: "",
          select: false
        },
        pendingSecret: {
          type: String,
          default: "",
          select: false
        },
        recoveryCodeHashes: {
          type: [String],
          default: [],
          select: false
        },
        lastUsedCounter: { type: Number, default: 0, select: false }
      }
    },
    registrationConsent: {
      type: new mongoose.Schema(
        {
          acceptedAt: { type: Date, required: true },
          version: { type: String, required: true, maxlength: 40 },
          source: { type: String, enum: ["password", "google", "facebook"], required: true }
        },
        { _id: false }
      ),
      default: undefined,
      select: false
    },
    emailVerification: {
      lastSentAt: { type: Date, default: null },
      // Chỉ tài khoản được tạo khi Admin bật yêu cầu xác minh mới bị chặn đăng nhập.
      // Default false giữ tương thích cho toàn bộ tài khoản đã tồn tại trước tính năng này.
      required: {
        type: Boolean,
        default: false
      },
      verified: {
        type: Boolean,
        default: false
      },
      verifiedAt: {
        type: Date,
        default: null
      }
    },
    accountControl: {
      lockedUntil: { type: Date, default: null },
      lockReason: { type: String, default: "", maxlength: 500 },
      lockedAt: { type: Date, default: null },
      lockedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      forcePasswordChange: { type: Boolean, default: false },
      forcePasswordChangeSetAt: { type: Date, default: null }
    },
    notifyVnClock: { type: Date, select: false },
    activeSessionId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      select: false
    },
    lastLoginAt: { type: Date, default: null },
    lastLoginIp: { type: String, default: "" },
    lastLoginUserAgent: { type: String, default: "" },
    lastSeenAt: { type: Date, default: null },
    lastPath: { type: String, default: "" },
    lastClient: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

userSchema.index(
  { "telegram.chatId": 1 },
  { unique: true, partialFilterExpression: { "telegram.chatId": { $type: "string" } } }
);

userSchema.set("toJSON", {
  transform(doc, ret) {
    delete ret.loginMethodLease;
    delete ret.passwordHash;
    if (ret.telegram) delete ret.telegram.chatId;
    delete ret.passkeyUserHandle;
    delete ret.loginHistory;
    delete ret.registrationConsent;
    delete ret.activeSessionId;
    delete ret.notifyVnClock;
    if (ret.accountControl) {
      delete ret.accountControl.lockReason;
      delete ret.accountControl.lockedBy;
      delete ret.accountControl.lockedAt;
    }
    if (ret.settings?.f2a) {
      delete ret.settings.f2a.secret;
      delete ret.settings.f2a.pendingSecret;
      delete ret.settings.f2a.recoveryCodeHashes;
      delete ret.settings.f2a.lastUsedCounter;
    }
    return ret;
  }
});

module.exports = mongoose.model("User", userSchema);
