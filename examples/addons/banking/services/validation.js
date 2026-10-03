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
    throw new BankingError("api_invalid", 502);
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
  api_disabled: ["Ngân hàng này đang bị tắt trong cấu hình tiện ích.", "This bank is disabled in addon settings."],
  api_failed: [
    "Chưa nhận được kết quả chắc chắn từ ngân hàng. Kiểm tra trước khi thử lại.",
    "The bank result is uncertain. Check before retrying."
  ],
  api_invalid: [
    "Phản hồi ngân hàng không đúng định dạng API của app cũ.",
    "The bank response differs from the legacy API format."
  ],
  api_rejected: [
    "Ngân hàng từ chối yêu cầu. Kiểm tra tài khoản hoặc mã xác thực.",
    "The bank rejected the request. Check credentials or verification."
  ],
  login_again: ["Hãy đăng nhập lại bằng API trực tiếp.", "Sign in again using the direct API."],
  unsupported: [
    "Thao tác/ngân hàng này chưa được hỗ trợ trong bản API trực tiếp.",
    "This bank or operation is not supported by the direct API."
  ],
  browser_required: [
    "Chưa có Chromium. Cần cập nhật ứng dụng trên máy chủ.",
    "Chromium is unavailable. Update the server application."
  ],
  browser_login_failed: [
    "Không hoàn tất được đăng nhập Techcombank. Kiểm tra giao diện ngân hàng và thử lại.",
    "Techcombank browser login did not complete. Check the bank UI and retry."
  ],
  password_required: ["Nhập mật khẩu ngân hàng trong phần Sửa tài khoản.", "Enter the bank password in Edit account."],
  public_key_invalid: [
    "Khóa công khai Vietcombank không hợp lệ; không nhập khóa riêng.",
    "Invalid Vietcombank public key; do not enter a private key."
  ],
  account_mismatch: [
    "Dữ liệu ngân hàng không khớp số tài khoản đã chọn.",
    "Bank data does not match the selected account."
  ],
  recipient_mismatch: [
    "Người nhận hoặc số tiền ngân hàng trả về không khớp. Lệnh chưa được xác nhận.",
    "Bank-returned recipient or amount differs. Transfer was not confirmed."
  ],
  manual_reconcile: [
    "API cũ chưa có tra trạng thái chuyển khoản. Kiểm tra trên ứng dụng ngân hàng rồi ghi kết quả đối soát thủ công.",
    "The legacy API has no transfer status endpoint. Check the bank app and record a manual reconciliation."
  ],
  forbidden: ["Bạn không có quyền thực hiện thao tác này.", "You cannot perform this action."],
  not_connected: ["Vui lòng đăng nhập tài khoản ngân hàng trước.", "Connect the bank account first."],
  expired: [
    "Yêu cầu xác thực đã hết hạn hoặc đã được xử lý.",
    "Verification request expired or was already processed."
  ],
  confirm_required: ["Cần xác nhận thông tin chuyển khoản trước khi gửi.", "Confirm transfer details before sending."],
  disabled: ["Tiện ích đang dừng.", "The addon is stopping."]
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
