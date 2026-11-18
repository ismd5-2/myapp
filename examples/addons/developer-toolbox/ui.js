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
          name: ["Secure Token Generator", "Secure Token Generator"],
          description: "P2 tool #3",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["token-generator"]
        },
        {
          id: "bcrypt-tool",
          category: "crypto",
          name: ["Bcrypt Hash & Verify", "Bcrypt Hash & Verify"],
          description: "P2 tool #4",
          assets: ["assets/p2-security.js", "assets/p2-security-vendor.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["bcrypt-tool"]
        },
        {
          id: "ulid-generator",
          category: "crypto",
          name: ["ULID Generator", "ULID Generator"],
          description: "P2 tool #5",
          assets: ["assets/p2-security.js", "assets/p2-security-vendor.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["ulid-generator"]
        },
        {
          id: "encryption",
          category: "crypto",
          name: ["AES Encryption / Decryption", "AES Encryption / Decryption"],
          description: "P2 tool #6",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["encryption"]
        },
        {
          id: "bip39",
          category: "crypto",
          name: ["BIP39 Mnemonic (Testing Only)", "BIP39 Mnemonic (Testing Only)"],
          description: "P2 tool #7",
          assets: ["assets/p2-security.js", "assets/p2-security-vendor.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["bip39"]
        },
        {
          id: "hmac-generator",
          category: "crypto",
          name: ["HMAC Generator", "HMAC Generator"],
          description: "P2 tool #8",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["hmac-generator"]
        },
        {
          id: "rsa-keypair",
          category: "crypto",
          name: ["RSA Key Pair Generator", "RSA Key Pair Generator"],
          description: "P2 tool #9",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["rsa-keypair"]
        },
        {
          id: "password-strength",
          category: "crypto",
          name: ["Password Strength Estimator", "Password Strength Estimator"],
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
          name: ["PDF Signature Inspector (UNVERIFIED)", "PDF Signature Inspector (UNVERIFIED)"],
          description: "P2 tool #11",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["pdf-signature-checker"]
        },
        {
          id: "otp-generator",
          category: "web",
          name: ["TOTP / OTP Generator", "TOTP / OTP Generator"],
          description: "P2 tool #38",
          assets: ["assets/p2-security.js", "assets/p2-security-views.js"],
          global: "DeveloperToolboxP2SecurityViews",
          args: ["otp-generator"]
        },
        {
          id: "qr-code",
          category: "image",
          name: ["QR Code Generator", "QR Code Generator"],
          description: "P2 tool #48",
          assets: ["assets/p2-media-vendor.js", "assets/p2-media-views.js"],
          global: "DeveloperToolboxP2MediaViews",
          args: ["qr-code"]
        },
        {
          id: "wifi-qr",
          category: "image",
          name: ["WiFi QR Generator", "WiFi QR Generator"],
          description: "P2 tool #49",
          assets: ["assets/p2-media-vendor.js", "assets/p2-media-views.js"],
          global: "DeveloperToolboxP2MediaViews",
          args: ["wifi-qr"]
        },
        {
          id: "camera-recorder",
          category: "image",
          name: ["Camera Recorder", "Camera Recorder"],
          description: "P2 tool #51",
          assets: ["assets/p2-media-views.js"],
          global: "DeveloperToolboxP2MediaViews",
          args: ["camera-recorder"]
        },
        {
          id: "mac-lookup",
          category: "network",
          name: ["MAC Vendor Lookup (Offline OUI)", "MAC Vendor Lookup (Offline OUI)"],
          description: "P2 tool #69",
          assets: ["assets/p2-extras-views.js"],
          global: "DeveloperToolboxP2ExtrasViews",
          args: ["mac-lookup"]
        },
        {
          id: "chronometer",
          category: "measurement",
          name: ["Chronometer / Stopwatch", "Chronometer / Stopwatch"],
          description: "P2 tool #75",
          assets: ["assets/p2-extras-views.js"],
          global: "DeveloperToolboxP2ExtrasViews",
          args: ["chronometer"]
        },
        {
          id: "benchmark-builder",
          category: "development",
          name: ["Benchmark Builder", "Benchmark Builder"],
          description: "P2 tool #77",
          assets: ["assets/p2-extras-views.js"],
          global: "DeveloperToolboxP2ExtrasViews",
          args: ["benchmark-builder"]
        },
        {
          id: "phone-parser",
          category: "data",
          name: ["Phone Number Parser", "Phone Number Parser"],
          description: "P2 tool #85",
          assets: ["assets/p2-media-vendor.js", "assets/p2-media-views.js"],
          global: "DeveloperToolboxP2MediaViews",
          args: ["phone-parser"]
        },
        {
          id: "integer-base",
          category: "converter",
          name: ["Integer Base Converter", "Integer Base Converter"],
          description: "P2 tool #14",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["integer-base"]
        },
        {
          id: "roman-numeral",
          category: "converter",
          name: ["Roman Numeral Converter", "Roman Numeral Converter"],
          description: "P2 tool #15",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["roman-numeral"]
        },
        {
          id: "color-converter",
          category: "converter",
          name: ["Color Converter", "Color Converter"],
          description: "P2 tool #17",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["color-converter"]
        },
        {
          id: "case-converter",
          category: "converter",
          name: ["Case Converter", "Case Converter"],
          description: "P2 tool #18",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["case-converter"]
        },
        {
          id: "nato-alphabet",
          category: "converter",
          name: ["NATO Phonetic Alphabet", "NATO Phonetic Alphabet"],
          description: "P2 tool #19",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["nato-alphabet"]
        },
        {
          id: "text-to-binary",
          category: "converter",
          name: ["Text ↔ Binary", "Text ↔ Binary"],
          description: "P2 tool #20",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["text-to-binary"]
        },
        {
          id: "text-to-unicode",
          category: "converter",
          name: ["Text ↔ Unicode", "Text ↔ Unicode"],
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
          name: ["HTML Entities", "HTML Entities"],
          description: "P2 tool #33",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["html-entities"]
        },
        {
          id: "device-info",
          category: "web",
          name: ["Device Information", "Device Information"],
          description: "P2 tool #35",
          assets: ["assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["device-info"]
        },
        {
          id: "meta-tag-generator",
          category: "web",
          name: ["Meta Tag Generator", "Meta Tag Generator"],
          description: "P2 tool #37",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["meta-tag-generator"]
        },
        {
          id: "mime-types",
          category: "web",
          name: ["MIME Types", "MIME Types"],
          description: "P2 tool #39",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["mime-types"]
        },
        {
          id: "keycode-tester",
          category: "development",
          name: ["Keyboard Keycode Tester", "Keyboard Keycode Tester"],
          description: "P2 tool #41",
          assets: ["assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["keycode-tester"]
        },
        {
          id: "slugify",
          category: "text",
          name: ["Slugify", "Slugify"],
          description: "P2 tool #42",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["slugify"]
        },
        {
          id: "html-editor",
          category: "web",
          name: ["HTML Editor", "HTML Editor"],
          description: "P2 tool #43",
          assets: ["assets/p2-render.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["html-editor"]
        },
        {
          id: "safelink-decoder",
          category: "web",
          name: ["Outlook Safe Links Decoder", "Outlook Safe Links Decoder"],
          description: "P2 tool #47",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["safelink-decoder"]
        },
        {
          id: "svg-placeholder",
          category: "image",
          name: ["SVG Placeholder Generator", "SVG Placeholder Generator"],
          description: "P2 tool #50",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["svg-placeholder"]
        },
        {
          id: "random-port",
          category: "development",
          name: ["Random Port", "Random Port"],
          description: "P2 tool #54",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["random-port"]
        },
        {
          id: "email-normalizer",
          category: "text",
          name: ["Email Normalizer", "Email Normalizer"],
          description: "P2 tool #63",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["email-normalizer"]
        },
        {
          id: "random-mac",
          category: "network",
          name: ["MAC Address Generator", "MAC Address Generator"],
          description: "P2 tool #70",
          assets: ["assets/p2-convert.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["random-mac"]
        },
        {
          id: "math-evaluator",
          category: "math",
          name: ["Math Evaluator", "Math Evaluator"],
          description: "P2 tool #72",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["math-evaluator"]
        },
        {
          id: "eta-calculator",
          category: "math",
          name: ["ETA Calculator", "ETA Calculator"],
          description: "P2 tool #73",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["eta-calculator"]
        },
        {
          id: "percentage-calculator",
          category: "math",
          name: ["Percentage Calculator", "Percentage Calculator"],
          description: "P2 tool #74",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["percentage-calculator"]
        },
        {
          id: "temperature-converter",
          category: "measurement",
          name: ["Temperature Converter", "Temperature Converter"],
          description: "P2 tool #76",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["temperature-converter"]
        },
        {
          id: "lorem-ipsum",
          category: "text",
          name: ["Lorem Ipsum", "Lorem Ipsum"],
          description: "P2 tool #78",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["lorem-ipsum"]
        },
        {
          id: "text-statistics",
          category: "text",
          name: ["Text Statistics", "Text Statistics"],
          description: "P2 tool #79",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["text-statistics"]
        },
        {
          id: "emoji-explorer",
          category: "text",
          name: ["Emoji Explorer", "Emoji Explorer"],
          description: "P2 tool #80",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["emoji-explorer"]
        },
        {
          id: "string-obfuscator",
          category: "text",
          name: ["String Obfuscator ROT13", "String Obfuscator ROT13"],
          description: "P2 tool #81",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["string-obfuscator"]
        },
        {
          id: "numeronym",
          category: "text",
          name: ["Numeronym Generator", "Numeronym Generator"],
          description: "P2 tool #83",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["numeronym"]
        },
        {
          id: "ascii-art",
          category: "text",
          name: ["ASCII Art", "ASCII Art"],
          description: "P2 tool #84",
          assets: ["assets/p2-math.js", "assets/p2-views.js"],
          global: "DeveloperToolboxP2Views",
          args: ["ascii-art"]
        },
        {
          id: "iban-validator",
          category: "data",
          name: ["IBAN Validator", "IBAN Validator"],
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
          name: ["List Converter", "List Converter"],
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
          name: ["URL Parser", "URL Parser"],
          description: "P1 tool #34",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["url-parser"]
        },
        {
          id: "basic-auth",
          category: "web",
          name: ["Basic Auth Generator", "Basic Auth Generator"],
          description: "P1 tool #36",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["basic-auth"]
        },
        {
          id: "http-status",
          category: "web",
          name: ["HTTP Status Codes", "HTTP Status Codes"],
          description: "P1 tool #45",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["http-status"]
        },
        {
          id: "git-memo",
          category: "development",
          name: ["Git Memo", "Git Memo"],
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
          name: ["SQL Formatter", "SQL Formatter"],
          description: "P1 tool #58",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["sql-formatter"]
        },
        {
          id: "chmod-calculator",
          category: "development",
          name: ["Chmod Calculator", "Chmod Calculator"],
          description: "P1 tool #59",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["chmod-calculator"]
        },
        {
          id: "xml-formatter",
          category: "converter",
          name: ["XML Formatter", "XML Formatter"],
          description: "P1 tool #61",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["xml-formatter"]
        },
        {
          id: "yaml-viewer",
          category: "development",
          name: ["YAML Viewer", "YAML Viewer"],
          description: "P1 tool #62",
          assets: ["assets/p1-data.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["yaml-viewer"]
        },
        {
          id: "regex-cheatsheet",
          category: "development",
          name: ["Regex Cheatsheet", "Regex Cheatsheet"],
          description: "P1 tool #65",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["regex-cheatsheet"]
        },
        {
          id: "ipv4-subnet",
          category: "network",
          name: ["IPv4 Subnet Calculator", "IPv4 Subnet Calculator"],
          description: "P1 tool #66",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["ipv4-subnet"]
        },
        {
          id: "ipv4-converter",
          category: "network",
          name: ["IPv4 Address Converter", "IPv4 Address Converter"],
          description: "P1 tool #67",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["ipv4-converter"]
        },
        {
          id: "ipv4-range-expander",
          category: "network",
          name: ["IPv4 Range Expander", "IPv4 Range Expander"],
          description: "P1 tool #68",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["ipv4-range-expander"]
        },
        {
          id: "ipv6-ula",
          category: "network",
          name: ["IPv6 ULA Generator", "IPv6 ULA Generator"],
          description: "P1 tool #71",
          assets: ["assets/p1-network.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["ipv6-ula"]
        },
        {
          id: "text-diff",
          category: "text",
          name: ["Text Diff", "Text Diff"],
          description: "P1 tool #82",
          assets: ["assets/p1-developer.js", "assets/p1-views.js"],
          global: "DeveloperToolboxP1Views",
          args: ["text-diff"]
        },
        {
          id: "url-codec",
          category: "web",
          name: ["URL Encode / Decode", "URL Encode / Decode"],
          assets: ["components/url-codec/assets/client-internet-tools.js"],
          global: "ClientInternetTools",
          args: ["url-codec"]
        },
        {
          id: "json-tools",
          category: "development",
          name: ["JSON Format", "JSON Format"],
          assets: ["assets/json-formatter.js"],
          global: "DeveloperJsonFormatter",
          args: []
        },
        {
          id: "json-minify",
          name: ["JSON Minify", "JSON Minify"],
          category: "development",
          assets: ["assets/json-diff.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["json-minify"]
        },
        {
          id: "json-diff",
          name: ["JSON Diff", "JSON Diff"],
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
          name: ["Hash", "Hash"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["hash-generator"]
        },
        {
          id: "uuid-generator",
          category: "crypto",
          name: ["UUID", "UUID"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["uuid-generator"]
        },
        {
          id: "password-generator",
          category: "crypto",
          name: ["Password", "Password"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["password-generator"]
        },
        {
          id: "jwt-decoder",
          name: ["JWT Parser & Verifier", "JWT Parser & Verifier"],
          category: "web",
          assets: ["assets/jwt-verifier.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["jwt-decoder"]
        },
        {
          id: "timestamp-converter",
          category: "converter",
          name: ["Timestamp", "Timestamp"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["timestamp-converter"]
        },
        {
          id: "cron-expression",
          category: "development",
          name: ["Cron", "Cron"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["cron-expression"]
        },
        {
          id: "regex-tester",
          name: ["Regex Tester", "Regex Tester"],
          category: "development",
          assets: ["assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["regex-tester"]
        },
        {
          id: "code-formatter",
          category: "development",
          name: ["Code Formatter", "Code Formatter"],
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
          name: ["Markdown", "Markdown"],
          assets: ["components/markdown-editor/assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["markdown-editor"]
        },
        {
          id: "text-tools",
          category: "text",
          name: ["Text Tools", "Text Tools"],
          assets: ["components/markdown-editor/assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["text-tools"]
        },
        {
          id: "user-agent-parser",
          category: "web",
          name: ["User-Agent", "User-Agent"],
          assets: ["components/user-agent-parser/assets/web-inspector-tools.js"],
          global: "WebInspectorTools",
          args: ["user-agent-parser"]
        }
      ]
    });
  if (window.DeveloperToolboxWorkbench) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/developer-toolbox/assets/assets/workbench.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
