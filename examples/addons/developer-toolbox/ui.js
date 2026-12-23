/** Real Developer Toolbox composite utility. */
(() => {
  const root = document.querySelector('[data-addon-page="developer-toolbox"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () =>
    window.DeveloperToolboxWorkbench?.init?.(root, {
      id: "developer-toolbox",
      tools: [
        {
          id: "token-generator",
          category: "crypto",
          name: ["Tạo token an toàn", "Secure Token Generator"],
          description: "P2 tool #3",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["token-generator"]
        },
        {
          id: "bcrypt-tool",
          category: "crypto",
          name: ["Băm và kiểm tra bcrypt", "Bcrypt Hash & Verify"],
          description: "P2 tool #4",
          assets: ["assets/p2-security.js", "assets/p2-security-vendor.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["bcrypt-tool"]
        },
        {
          id: "ulid-generator",
          category: "crypto",
          name: ["Tạo ULID", "ULID Generator"],
          description: "P2 tool #5",
          assets: ["assets/p2-security.js", "assets/p2-security-vendor.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["ulid-generator"]
        },
        {
          id: "encryption",
          category: "crypto",
          name: ["Mã hóa và giải mã AES", "AES Encryption / Decryption"],
          description: "P2 tool #6",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["encryption"]
        },
        {
          id: "bip39",
          category: "crypto",
          name: ["Cụm từ BIP39 (chỉ thử nghiệm)", "BIP39 Mnemonic (Testing Only)"],
          description: "P2 tool #7",
          assets: ["assets/p2-security.js", "assets/p2-security-vendor.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["bip39"]
        },
        {
          id: "hmac-generator",
          category: "crypto",
          name: ["Tạo mã HMAC", "HMAC Generator"],
          description: "P2 tool #8",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["hmac-generator"]
        },
        {
          id: "rsa-keypair",
          category: "crypto",
          name: ["Tạo cặp khóa RSA", "RSA Key Pair Generator"],
          description: "P2 tool #9",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["rsa-keypair"]
        },
        {
          id: "password-strength",
          category: "crypto",
          name: ["Đánh giá độ mạnh mật khẩu", "Password Strength Estimator"],
          description: "P2 tool #10",
          assets: [
            "assets/p2-security.js",
            "assets/p2-security-vendor.js",
            "assets/p2-strength-data-a.js",
            "assets/p2-strength-data-b.js",
            "assets/p2-security-views.js"
          ],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["password-strength"]
        },
        {
          id: "pdf-signature-checker",
          category: "crypto",
          name: ["Cấu trúc chữ ký PDF (chưa xác minh)", "PDF Signature Inspector (UNVERIFIED)"],
          description: "P2 tool #11",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["pdf-signature-checker"]
        },
        {
          id: "otp-generator",
          category: "web",
          name: ["Tạo mã TOTP / OTP", "TOTP / OTP Generator"],
          description: "P2 tool #38",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["otp-generator"]
        },
        {
          id: "qr-code",
          category: "image",
          name: ["Tạo mã QR", "QR Code Generator"],
          description: "P2 tool #48",
          assets: ["assets/p2-media-vendor.js", "assets/p2-media-views.js"],
          global: "DeveloperToolboxP2MediaViews",
          args: ["qr-code"]
        },
        {
          id: "wifi-qr",
          category: "image",
          name: ["Tạo mã QR WiFi", "WiFi QR Generator"],
          description: "P2 tool #49",
          assets: ["assets/p2-media-vendor.js", "assets/p2-media-views.js"],
          global: "DeveloperToolboxP2MediaViews",
          args: ["wifi-qr"]
        },
        {
          id: "camera-recorder",
          category: "image",
          name: ["Quay video", "Camera Recorder"],
          description: "P2 tool #51",
          assets: ["assets/p2-media-views.js"],
          global: "DeveloperToolboxP2MediaViews",
          args: ["camera-recorder"]
        },
        {
          id: "mac-lookup",
          category: "network",
          name: ["Tra hãng từ địa chỉ MAC", "MAC Vendor Lookup (Offline OUI)"],
          description: "P2 tool #69",
          assets: ["assets/p2-extras-views.js"],
          global: "DeveloperToolboxP2ExtrasViews",
          args: ["mac-lookup"]
        },
        {
          id: "chronometer",
          category: "measurement",
          name: ["Đồng hồ bấm giờ", "Chronometer / Stopwatch"],
          description: "P2 tool #75",
          assets: ["assets/p2-extras-views.js"],
          global: "DeveloperToolboxP2ExtrasViews",
          args: ["chronometer"]
        },
        {
          id: "benchmark-builder",
          category: "development",
          name: ["Đo hiệu năng", "Benchmark Builder"],
          description: "P2 tool #77",
          assets: ["assets/p2-extras-views.js"],
          global: "DeveloperToolboxP2ExtrasViews",
          args: ["benchmark-builder"]
        },
        {
          id: "phone-parser",
          category: "data",
          name: ["Phân tích số điện thoại", "Phone Number Parser"],
          description: "P2 tool #85",
          assets: ["assets/p2-media-vendor.js", "assets/p2-media-views.js"],
          global: "DeveloperToolboxP2MediaViews",
          args: ["phone-parser"]
        },
        {
          id: "integer-base",
          category: "converter",
          name: ["Chuyển đổi hệ đếm", "Integer Base Converter"],
          description: "P2 tool #14",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["integer-base"]
        },
        {
          id: "roman-numeral",
          category: "converter",
          name: ["Chuyển số La Mã", "Roman Numeral Converter"],
          description: "P2 tool #15",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["roman-numeral"]
        },
        {
          id: "color-converter",
          category: "converter",
          name: ["Chuyển đổi màu sắc", "Color Converter"],
          description: "P2 tool #17",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["color-converter"]
        },
        {
          id: "case-converter",
          category: "converter",
          name: ["Đổi chữ hoa và chữ thường", "Case Converter"],
          description: "P2 tool #18",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["case-converter"]
        },
        {
          id: "nato-alphabet",
          category: "converter",
          name: ["Bảng chữ cái NATO", "NATO Phonetic Alphabet"],
          description: "P2 tool #19",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["nato-alphabet"]
        },
        {
          id: "text-to-binary",
          category: "converter",
          name: ["Văn bản ↔ Nhị phân", "Text ↔ Binary"],
          description: "P2 tool #20",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["text-to-binary"]
        },
        {
          id: "text-to-unicode",
          category: "converter",
          name: ["Văn bản ↔ Unicode", "Text ↔ Unicode"],
          description: "P2 tool #21",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["text-to-unicode"]
        },
        {
          id: "markdown-to-html",
          category: "converter",
          name: ["Markdown → HTML", "Markdown → HTML"],
          description: "P2 tool #31",
          assets: ["assets/p2-render.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["markdown-to-html"]
        },
        {
          id: "html-entities",
          category: "web",
          name: ["Ký tự đặc biệt HTML", "HTML Entities"],
          description: "P2 tool #33",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["html-entities"]
        },
        {
          id: "device-info",
          category: "web",
          name: ["Thông tin thiết bị", "Device Information"],
          description: "P2 tool #35",
          assets: ["assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["device-info"]
        },
        {
          id: "meta-tag-generator",
          category: "web",
          name: ["Tạo thẻ meta", "Meta Tag Generator"],
          description: "P2 tool #37",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["meta-tag-generator"]
        },
        {
          id: "mime-types",
          category: "web",
          name: ["Tra kiểu MIME", "MIME Types"],
          description: "P2 tool #39",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["mime-types"]
        },
        {
          id: "keycode-tester",
          category: "development",
          name: ["Kiểm tra mã phím", "Keyboard Keycode Tester"],
          description: "P2 tool #41",
          assets: ["assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["keycode-tester"]
        },
        {
          id: "slugify",
          category: "text",
          name: ["Tạo đường dẫn slug", "Slugify"],
          description: "P2 tool #42",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["slugify"]
        },
        {
          id: "html-editor",
          category: "web",
          name: ["Soạn thảo HTML", "HTML Editor"],
          description: "P2 tool #43",
          assets: ["assets/p2-render.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["html-editor"]
        },
        {
          id: "safelink-decoder",
          category: "web",
          name: ["Giải mã Outlook Safe Links", "Outlook Safe Links Decoder"],
          description: "P2 tool #47",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["safelink-decoder"]
        },
        {
          id: "svg-placeholder",
          category: "image",
          name: ["Tạo ảnh mẫu SVG", "SVG Placeholder Generator"],
          description: "P2 tool #50",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["svg-placeholder"]
        },
        {
          id: "random-port",
          category: "development",
          name: ["Chọn cổng ngẫu nhiên", "Random Port"],
          description: "P2 tool #54",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["random-port"]
        },
        {
          id: "email-normalizer",
          category: "text",
          name: ["Chuẩn hóa email", "Email Normalizer"],
          description: "P2 tool #63",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["email-normalizer"]
        },
        {
          id: "random-mac",
          category: "network",
          name: ["Tạo địa chỉ MAC", "MAC Address Generator"],
          description: "P2 tool #70",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["random-mac"]
        },
        {
          id: "math-evaluator",
          category: "math",
          name: ["Tính biểu thức", "Math Evaluator"],
          description: "P2 tool #72",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["math-evaluator"]
        },
        {
          id: "eta-calculator",
          category: "math",
          name: ["Ước tính thời gian", "ETA Calculator"],
          description: "P2 tool #73",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["eta-calculator"]
        },
        {
          id: "percentage-calculator",
          category: "math",
          name: ["Tính phần trăm", "Percentage Calculator"],
          description: "P2 tool #74",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["percentage-calculator"]
        },
        {
          id: "temperature-converter",
          category: "measurement",
          name: ["Chuyển đổi nhiệt độ", "Temperature Converter"],
          description: "P2 tool #76",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["temperature-converter"]
        },
        {
          id: "lorem-ipsum",
          category: "text",
          name: ["Văn bản mẫu Lorem Ipsum", "Lorem Ipsum"],
          description: "P2 tool #78",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["lorem-ipsum"]
        },
        {
          id: "text-statistics",
          category: "text",
          name: ["Thống kê văn bản", "Text Statistics"],
          description: "P2 tool #79",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["text-statistics"]
        },
        {
          id: "emoji-explorer",
          category: "text",
          name: ["Tra cứu emoji", "Emoji Explorer"],
          description: "P2 tool #80",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["emoji-explorer"]
        },
        {
          id: "string-obfuscator",
          category: "text",
          name: ["Biến đổi chuỗi ROT13", "String Obfuscator ROT13"],
          description: "P2 tool #81",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["string-obfuscator"]
        },
        {
          id: "numeronym",
          category: "text",
          name: ["Viết tắt bằng số", "Numeronym Generator"],
          description: "P2 tool #83",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["numeronym"]
        },
        {
          id: "ascii-art",
          category: "text",
          name: ["Tạo chữ nghệ thuật ASCII", "ASCII Art"],
          description: "P2 tool #84",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["ascii-art"]
        },
        {
          id: "iban-validator",
          category: "data",
          name: ["Kiểm tra IBAN", "IBAN Validator"],
          description: "P2 tool #86",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["iban-validator"]
        },
        {
          id: "yaml-to-json",
          category: "converter",
          name: ["YAML → JSON", "YAML → JSON"],
          description: "P1 tool #22",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["yaml-to-json"]
        },
        {
          id: "yaml-to-toml",
          category: "converter",
          name: ["YAML → TOML", "YAML → TOML"],
          description: "P1 tool #23",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["yaml-to-toml"]
        },
        {
          id: "json-to-yaml",
          category: "converter",
          name: ["JSON → YAML", "JSON → YAML"],
          description: "P1 tool #24",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["json-to-yaml"]
        },
        {
          id: "json-to-toml",
          category: "converter",
          name: ["JSON → TOML", "JSON → TOML"],
          description: "P1 tool #25",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["json-to-toml"]
        },
        {
          id: "list-converter",
          category: "converter",
          name: ["Chuyển đổi danh sách", "List Converter"],
          description: "P1 tool #26",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["list-converter"]
        },
        {
          id: "toml-to-json",
          category: "converter",
          name: ["TOML → JSON", "TOML → JSON"],
          description: "P1 tool #27",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["toml-to-json"]
        },
        {
          id: "toml-to-yaml",
          category: "converter",
          name: ["TOML → YAML", "TOML → YAML"],
          description: "P1 tool #28",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["toml-to-yaml"]
        },
        {
          id: "xml-to-json",
          category: "converter",
          name: ["XML → JSON", "XML → JSON"],
          description: "P1 tool #29",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["xml-to-json"]
        },
        {
          id: "json-to-xml",
          category: "converter",
          name: ["JSON → XML", "JSON → XML"],
          description: "P1 tool #30",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["json-to-xml"]
        },
        {
          id: "url-parser",
          category: "web",
          name: ["Phân tích URL", "URL Parser"],
          description: "P1 tool #34",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["url-parser"]
        },
        {
          id: "basic-auth",
          category: "web",
          name: ["Tạo Basic Auth", "Basic Auth Generator"],
          description: "P1 tool #36",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["basic-auth"]
        },
        {
          id: "http-status",
          category: "web",
          name: ["Tra mã trạng thái HTTP", "HTTP Status Codes"],
          description: "P1 tool #45",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["http-status"]
        },
        {
          id: "git-memo",
          category: "development",
          name: ["Tra lệnh Git", "Git Memo"],
          description: "P1 tool #53",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["git-memo"]
        },
        {
          id: "json-to-csv",
          category: "converter",
          name: ["JSON → CSV", "JSON → CSV"],
          description: "P1 tool #57",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["json-to-csv"]
        },
        {
          id: "sql-formatter",
          category: "development",
          name: ["Định dạng SQL", "SQL Formatter"],
          description: "P1 tool #58",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["sql-formatter"]
        },
        {
          id: "chmod-calculator",
          category: "development",
          name: ["Tính quyền chmod", "Chmod Calculator"],
          description: "P1 tool #59",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["chmod-calculator"]
        },
        {
          id: "xml-formatter",
          category: "converter",
          name: ["Định dạng XML", "XML Formatter"],
          description: "P1 tool #61",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["xml-formatter"]
        },
        {
          id: "yaml-viewer",
          category: "development",
          name: ["Xem YAML", "YAML Viewer"],
          description: "P1 tool #62",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["yaml-viewer"]
        },
        {
          id: "regex-cheatsheet",
          category: "development",
          name: ["Tra cú pháp Regex", "Regex Cheatsheet"],
          description: "P1 tool #65",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["regex-cheatsheet"]
        },
        {
          id: "ipv4-subnet",
          category: "network",
          name: ["Tính mạng con IPv4", "IPv4 Subnet Calculator"],
          description: "P1 tool #66",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["ipv4-subnet"]
        },
        {
          id: "ipv4-converter",
          category: "network",
          name: ["Chuyển đổi địa chỉ IPv4", "IPv4 Address Converter"],
          description: "P1 tool #67",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["ipv4-converter"]
        },
        {
          id: "ipv4-range-expander",
          category: "network",
          name: ["Liệt kê dải IPv4", "IPv4 Range Expander"],
          description: "P1 tool #68",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["ipv4-range-expander"]
        },
        {
          id: "ipv6-ula",
          category: "network",
          name: ["Tạo IPv6 ULA", "IPv6 ULA Generator"],
          description: "P1 tool #71",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["ipv6-ula"]
        },
        {
          id: "text-diff",
          category: "text",
          name: ["So sánh văn bản", "Text Diff"],
          description: "P1 tool #82",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["text-diff"]
        },
        {
          id: "url-codec",
          category: "web",
          name: ["Mã hóa và giải mã URL", "URL Encode / Decode"],
          assets: ["components/url-codec/assets/client-internet-tools.js"],
          global: "ClientInternetTools",
          args: ["url-codec"]
        },
        {
          id: "json-tools",
          category: "development",
          name: ["Định dạng JSON", "JSON Format"],
          assets: ["assets/json-formatter.js"],
          global: "DeveloperJsonFormatter",
          args: []
        },
        {
          id: "json-minify",
          name: ["Thu gọn JSON", "JSON Minify"],
          category: "development",
          assets: ["assets/json-diff.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["json-minify"]
        },
        {
          id: "json-diff",
          name: ["So sánh JSON", "JSON Diff"],
          category: "development",
          assets: ["assets/json-diff.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["json-diff"]
        },
        {
          id: "base64-tools",
          category: "converter",
          name: ["Base64", "Base64"],
          assets: ["components/url-codec/assets/client-internet-tools.js"],
          global: "ClientInternetTools",
          args: ["base64-tools"]
        },
        {
          id: "hash-generator",
          category: "crypto",
          name: ["Tạo mã băm", "Hash"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["hash-generator"]
        },
        {
          id: "uuid-generator",
          category: "crypto",
          name: ["Tạo UUID", "UUID"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["uuid-generator"]
        },
        {
          id: "password-generator",
          category: "crypto",
          name: ["Tạo mật khẩu", "Password"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["password-generator"]
        },
        {
          id: "jwt-decoder",
          name: ["Đọc và xác minh JWT", "JWT Parser & Verifier"],
          category: "web",
          assets: ["assets/jwt-verifier.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["jwt-decoder"]
        },
        {
          id: "timestamp-converter",
          category: "converter",
          name: ["Chuyển đổi thời gian", "Timestamp"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["timestamp-converter"]
        },
        {
          id: "cron-expression",
          category: "development",
          name: ["Biểu thức Cron", "Cron"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["cron-expression"]
        },
        {
          id: "regex-tester",
          name: ["Thử Regex", "Regex Tester"],
          category: "development",
          assets: ["assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["regex-tester"]
        },
        {
          id: "code-formatter",
          category: "development",
          name: ["Định dạng mã nguồn", "Code Formatter"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["code-formatter"],
          apiBase: "/api/addons/developer-toolbox/code-formatter"
        },
        {
          id: "docker-compose",
          name: ["Docker Run → Compose", "Docker Run → Compose"],
          category: "development",
          assets: ["assets/docker-convert.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["docker-compose"]
        },
        {
          id: "markdown-editor",
          category: "converter",
          name: ["Soạn thảo Markdown", "Markdown"],
          assets: ["components/markdown-editor/assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["markdown-editor"]
        },
        {
          id: "text-tools",
          category: "text",
          name: ["Xử lý văn bản", "Text Tools"],
          assets: ["components/markdown-editor/assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["text-tools"]
        },
        {
          id: "user-agent-parser",
          category: "web",
          name: ["Phân tích User-Agent", "User-Agent"],
          assets: ["components/user-agent-parser/assets/web-inspector-tools.js"],
          global: "WebInspectorTools",
          args: ["user-agent-parser"]
        }
      ]
    });
  if (window.DeveloperToolboxWorkbench?.revision === (root.dataset.addonRevision || "")) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/developer-toolbox/assets/assets/workbench.js";
  script.defer = true;
  script.addEventListener(
    "load",
    () => {
      if (root.isConnected) start();
    },
    { once: true }
  );
  script.addEventListener(
    "error",
    () => {
      script.remove();
      if (!root.isConnected) return;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn-sm btn-light-primary";
      retry.textContent = root.dataset.lang === "vi" ? "Tải lại danh mục công cụ" : "Retry loading tools";
      retry.addEventListener("click", () => globalThis.location.reload(), { once: true });
      root.querySelector("[data-addon-mount]")?.replaceChildren(retry);
    },
    { once: true }
  );
  document.head.append(script);
})();
