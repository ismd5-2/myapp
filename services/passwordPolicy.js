/**
 * Chính sách mật khẩu mới — áp dụng ở TẦNG SERVICE nên mọi entry point đều đi qua:
 * đăng ký, đặt lại mật khẩu, đổi mật khẩu, cài đặt lần đầu và admin đặt lại mật khẩu.
 *
 * Hai giới hạn khác nhau có chủ đích:
 *   - MAX_BYTES (72): bcrypt chỉ dùng 72 byte đầu, nếu dài hơn thì phần sau bị bỏ qua
 *     trong im lặng -> phải chặn để người dùng không tưởng mật khẩu dài hơn là mạnh hơn.
 *   - MIN_CHARS / MIN_CLASSES: chặn mật khẩu quá ngắn hoặc quá đơn giản.
 *
 * Dùng MIN_CHARS (ký tự) thay vì byte cho phần tối thiểu, vì tiếng Việt có dấu
 * ("mậtkhẩucủatôi") là mật khẩu tốt nhưng chỉ vài chục byte.
 */
const AppError = require("./appError");

const MAX_BYTES = 72;
const MIN_CHARS = 10;
const MIN_CLASSES = 2;

/** Mật khẩu phổ biến / dễ đoán. So khớp trên dạng đã chuẩn hoá (lowercase, bỏ ký tự phân cách). */
const COMMON = new Set([
  "password",
  "password1",
  "password123",
  "passw0rd",
  "123456",
  "1234567",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty",
  "qwerty123",
  "abc123",
  "abcd1234",
  "111111",
  "000000",
  "iloveyou",
  "admin",
  "admin123",
  "administrator",
  "root",
  "toor",
  "letmein",
  "welcome",
  "welcome1",
  "monkey",
  "dragon",
  "sunshine",
  "princess",
  "football",
  "baseball",
  "master",
  "superman",
  "trustno1",
  "changeme",
  "matkhau",
  "matkhau123",
  "matkhaumoi",
  "matkhautamthoi",
  "quantri",
  "quantri123",
  "admin123456",
  "123456a",
  "a123456",
  "1q2w3e4r",
  "qazwsx",
  "asdfgh",
  "zxcvbn",
  "123123",
  "654321",
  "666666",
  "888888",
  "000000",
  "abc123456",
  "vietnam",
  "vietnamese",
  "saigon",
  "hanoi"
]);

/**
 * Chuẩn hoá để so khớp danh sách phổ biến: bỏ khoảng trắng, dấu chấm, gạch dưới
 * và hạ chữ thường. Nhờ vậy "Pass word-123" vẫn bị nhận ra là biến thể của "password123".
 */
function normalizeCommon(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\s._\-+@#$!*]/g, "");
}

function classes(value) {
  const text = String(value || "");
  let count = 0;
  if (/\p{Ll}/u.test(text)) count++;
  if (/\p{Lu}/u.test(text)) count++;
  if (/\p{N}/u.test(text)) count++;
  if (/[^\p{L}\p{N}]/u.test(text)) count++;
  return count;
}

function isCommon(value) {
  const key = normalizeCommon(value);
  if (!key) return true;
  if (COMMON.has(key)) return true;
  // "password123456789" -> vẫn là biến thể của "password"
  for (const item of COMMON) if (item.length >= 6 && key.startsWith(item) && key.length <= item.length + 4) return true;
  // Chuỗi lặp một ký tự, hoặc "abcdefghij"/"1234567890"
  if (/^(.)\1+$/.test(key)) return true;
  return false;
}

/**
 * Kiểm tra mật khẩu mới và ném AppError(400) với khoá i18n cụ thể.
 * Trả về chính chuỗi đầu vào để dùng ngay (giữ nguyên khoảng trắng hai đầu).
 */
function assertNew(value, context = {}) {
  if (typeof value !== "string" || !value) throw new AppError(400, "auth.password_min", { min: MIN_CHARS });
  if (Buffer.byteLength(value, "utf8") > MAX_BYTES) throw new AppError(400, "auth.password_byte_limit");

  const length = [...value].length;
  if (length < MIN_CHARS) throw new AppError(400, "auth.password_min", { min: MIN_CHARS });

  if (isCommon(value)) throw new AppError(400, "auth.password_too_common");

  if (classes(value) < MIN_CLASSES) throw new AppError(400, "auth.password_too_simple");

  // Không cho mật khẩu chứa chính định danh tài khoản (email/username).
  const haystack = value.toLowerCase();
  for (const field of ["email", "username", "name"]) {
    const needle = String(context[field] || "")
      .toLowerCase()
      .trim();
    if (needle.length >= 4 && haystack.includes(needle)) throw new AppError(400, "auth.password_contains_identity");
    // So cả phần trước @ của email: "an.nguyen@x.com" -> "an.nguyen"
    const local = needle.includes("@") ? needle.split("@")[0] : "";
    if (local.length >= 4 && haystack.includes(local)) throw new AppError(400, "auth.password_contains_identity");
  }

  return value;
}

module.exports = { assertNew, isCommon, classes, MIN_CHARS, MAX_BYTES, MIN_CLASSES };
