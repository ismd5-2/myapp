/**
 * Phát hiện PHP CLI trong môi trường test.
 *
 * Nhiều test (docker/vps/nginx agent) chạy fixture PHP thật để kiểm tra protocol
 * giữa Node và agent. Docker image có PHP, nhưng máy dev tối giản hoặc runner
 * thiếu PHP sẽ làm cả suite đỏ vì `spawnSync php ENOENT` — đó không phải lỗi logic.
 * Vì vậy các test này dùng `phpAvailable` + thông điệp skip rõ ràng, không im lặng bỏ qua.
 *
 * Ưu tiên biến môi trường PHP_BIN để CI có thể trỏ tới binary cụ thể.
 */
const { spawnSync } = require("node:child_process");

const PHP_BIN = process.env.PHP_BIN || "php";

function probe() {
  try {
    return spawnSync(PHP_BIN, ["-v"], { encoding: "utf8" }).status === 0;
  } catch {
    return false;
  }
}

const phpAvailable = probe();
const skipMessage = "PHP CLI unavailable in this environment (set PHP_BIN to enable)";

module.exports = { PHP_BIN, phpAvailable, skipMessage };
