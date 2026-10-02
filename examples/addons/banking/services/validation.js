"use strict";
class BankingError extends Error {
  constructor(code = "invalid", statusCode = 400) {
    super(code);
    this.code = code;
    this.statusCode = statusCode;
  }
}
const banks = Object.freeze({ tcb: "Techcombank", mb: "MB Bank", vcb: "Vietcombank" });
function text(value, max = 200, required = true) {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) throw new BankingError();
  return value.trim();
}
function amount(value, signed = false) {
  const valueText = String(value ?? "");
  if (!(signed ? /^-?\d{1,15}(?:\.\d{1,2})?$/ : /^[1-9]\d{0,14}$/).test(valueText)) throw new BankingError();
  return valueText;
}
function date(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(new Date(value).getTime()) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new BankingError();
  return value;
}
function range(input = {}) {
  const to = date(input.to || new Date().toISOString().slice(0, 10));
  const from = date(input.from || new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10));
  if (from > to || new Date(to) - new Date(from) > 180 * 86400000) throw new BankingError();
  return { from, to };
}
function account(input, creating = false) {
  const result = {
    name: text(input.name, 100),
    autoRefresh: input.autoRefresh === true,
    autoSync: input.autoSync === true,
    interval: Number(input.interval || 300)
  };
  if (!Number.isInteger(result.interval) || result.interval < 60 || result.interval > 86400) throw new BankingError();
  if (input.password !== undefined) {
    if (typeof input.password !== "string" || input.password.length > 256) throw new BankingError();
    result.password = input.password;
  }
  if (creating) {
    if (!Object.hasOwn(banks, input.bank)) throw new BankingError();
    result.bank = input.bank;
    result.username = text(input.username, 100);
    result.accountNumber = text(input.accountNumber, 34);
    if (!/^[A-Za-z0-9-]{3,34}$/.test(result.accountNumber)) throw new BankingError();
  }
  return result;
}
function transaction(row) {
  const at = new Date(row.occurredAt);
  if (!Number.isFinite(at.getTime()) || !["credit", "debit"].includes(row.direction))
    throw new BankingError("connector_invalid", 502);
  return {
    transactionId: text(row.transactionId, 100),
    amount: amount(row.amount, true),
    direction: row.direction,
    description: text(row.description || "", 1000, false),
    occurredAt: at,
    currency: "VND"
  };
}
function transfer(input) {
  const accountNumber = text(input.accountNumber, 34);
  if (!/^[A-Za-z0-9-]{3,34}$/.test(accountNumber)) throw new BankingError();
  return {
    bankCode: text(input.bankCode, 30),
    accountNumber,
    accountName: text(input.accountName, 100),
    amount: amount(input.amount),
    description: text(input.description, 200),
    currency: "VND"
  };
}
const messages = {
  invalid: ["Dữ liệu không hợp lệ.", "Invalid input."],
  not_found: ["Không tìm thấy dữ liệu.", "Record not found."],
  busy: ["Tài khoản đang xử lý. Thử lại sau.", "Account is busy. Try again later."],
  pending_transfer: [
    "Hãy hoàn tất hoặc đối soát lệnh chuyển khoản đang chờ trước.",
    "Complete or reconcile the pending transfer first."
  ],
  connector_required: [
    "Quản trị viên cần cấu hình và bật connector cho ngân hàng này.",
    "An administrator must configure and enable this bank connector."
  ],
  connector_failed: [
    "Không nhận được kết quả chắc chắn từ connector. Kiểm tra trạng thái trước khi thử lại.",
    "The connector result is uncertain. Check status before retrying."
  ],
  connector_invalid: ["Connector trả dữ liệu không đúng hợp đồng API.", "Connector returned an invalid API response."],
  connector_rejected: [
    "Connector từ chối yêu cầu. Kiểm tra tài khoản hoặc mã xác thực.",
    "Connector rejected the request. Check the account or verification code."
  ],
  forbidden: ["Bạn không có quyền thực hiện thao tác này.", "You cannot perform this action."],
  not_connected: ["Vui lòng đăng nhập tài khoản ngân hàng trước.", "Connect the bank account first."],
  expired: [
    "Yêu cầu xác thực đã hết hạn hoặc đã được xử lý.",
    "Verification request expired or was already processed."
  ],
  confirm_required: ["Cần xác nhận thông tin chuyển khoản trước khi gửi.", "Confirm transfer details before sending."],
  disabled: ["Tiện ích đang dừng.", "The addon is stopping."],
  key_required: [
    "Nhập khóa API mới khi thay đổi địa chỉ connector.",
    "Enter a new API key when changing the connector URL."
  ]
};
module.exports = {
  BankingError,
  banks,
  text,
  amount,
  date,
  range,
  account,
  transaction,
  transfer,
  message: (code, lang) => (messages[code] || messages.invalid)[lang === "vi" ? 0 : 1]
};
