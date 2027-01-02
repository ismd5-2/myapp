package com.ismd5.app

import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import com.ismd5.core.*
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.*
import org.junit.runner.RunWith
import org.robolectric.*
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],qualifiers="vi-w390dp-h844dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MorpheComposeTest {
    @get:Rule val compose=createEmptyComposeRule()
    private lateinit var controller: ActivityController<ComponentActivity>
    private lateinit var activity: ComponentActivity
    @Before fun setup() {
        controller=Robolectric.buildActivity(ComponentActivity::class.java).setup()
        activity=controller.get()
        activity.enableEdgeToEdge()
    }
    @After fun finish() {controller.pause().stop().destroy()}

    private val exampleOrder = AdminOrder(ShopOrder("1".repeat(24), "DH-00124", "fulfilled",
        "2026-12-29T08:34:00.000Z", 125000, listOf(Line("3".repeat(24), "Báo cáo tháng",
            "service", 1, 125000, 125000, true)), ""), "2".repeat(24), "Minh Anh")
    private val exampleProduct = CatalogItem("3".repeat(24), "reports-30", "Gói báo cáo nâng cao",
        "service", 125000, true, 5, 18, "Xem và xuất báo cáo theo từng tháng.")

    private val sampleIncident = DeskItem(AdminSection.INCIDENTS, "c".repeat(24), "Độ trễ phản hồi tăng",
        "open", 7, null, "", "critical", "2026-12-31T07:00:00.000Z", "2026-12-31T06:01:00.000Z", 5)
    private val sampleJob = DeskItem(AdminSection.JOBS, "d".repeat(24), "reports.monthly", "failed",
        null, null, "", "", "", "2026-12-30T23:05:00.000Z", 2)

    @Composable private fun DashboardFixture(
        access: AdminAccess = AdminAccess(true, setOf("*")),
        section: AdminSection = AdminSection.OVERVIEW,
        select: (AdminSection) -> Unit = {}
    ) {
        val overview = AdminContent(listOf(AdminRow("users", "1,284"), AdminRow("admins", "6"),
            AdminRow("cronJobs", "18"), AdminRow("backups", "34")), emptyList())
        val people = listOf("Minh Anh", "Hoàng Nam", "Hà Vy").mapIndexed { i, name ->
            AdminUser(i.toString().padStart(24, '0'), name, "demo$i@example.org", "user", "active", true)
        }
        AdminDashboard(
            padding=PaddingValues(),siteName="ISMD5",access=access,
            section = section, page = 1,
            data = when (section) {
                AdminSection.OVERVIEW -> overview
                AdminSection.CATEGORIES -> AdminContent(emptyList(),listOf(AdminRow("Tools","tools",
                    category=ShopCategory("a".repeat(24),"tools","Tools","Demo",1))))
                AdminSection.NGINX_HOSTS -> AdminContent(emptyList(),listOf(AdminRow("","",hosting=
                    HostingItem.Host("Primary","production",true))))
                AdminSection.NGINX_RUNS -> AdminContent(emptyList(),listOf(AdminRow("","",hosting=
                    HostingItem.Operation("primary","web","reload","success","2027-01-01T08:00:00Z"))))
                AdminSection.ZONES -> AdminContent(emptyList(),listOf(AdminRow("","",hosting=
                    HostingItem.Zone("a".repeat(32),"example.org",true,false,false,true))))
                AdminSection.STREAMS -> AdminContent(emptyList(),listOf(AdminRow("","",stream=StreamUsage(
                    StreamApp("1".repeat(12),"Demo",1,false,false,StreamLimits(25,10,5,10,5)),4,200,2,false))),
                    streamState="online")
                AdminSection.LANGUAGES -> AdminContent(emptyList(),listOf(AdminRow("vi","",setting=
                    SettingEntry.Language("vi","Tiếng Việt",true,true,2000,21,5))))
                AdminSection.MAIL_SERVER -> AdminContent(emptyList(),listOf(AdminRow("SMTP","",setting=
                    SettingEntry.Mail(587,false,true,true,true,true))))
                AdminSection.CONFIG_KEYS -> AdminContent(emptyList(),listOf(AdminRow("","",setting=
                    SettingEntry.Config("site_language","string",true,false,false,2))))
                AdminSection.CONFIG_CHANGES -> AdminContent(emptyList(),listOf(AdminRow("","",setting=
                    SettingEntry.Change("2027-01-01T08:00:00Z",listOf("site_language")))))
                AdminSection.API_KEYS -> AdminContent(emptyList(),listOf(AdminRow("","",apiEntry=
                    ApiEntry.Credential("Demo","active",listOf("profile.read"),60,1,"",80,2,1,57))))
                AdminSection.API_ROUTES -> AdminContent(emptyList(),listOf(AdminRow("","",apiEntry=
                    ApiEntry.Route("GET","/api/admin",true,true))),apiSummary=ApiSummary(ApiControl.Recording(false)))
                AdminSection.JOURNEY -> AdminContent(emptyList(),listOf(AdminRow("","",apiEntry=
                    ApiEntry.Run("2027-01-01T08:00:00Z",true,false,"api",listOf(ProbeStep("api",55,"TIMEOUT"))))),
                    apiSummary=ApiSummary(ApiControl.Schedule(true,2,"read",5)))
                AdminSection.BACKUP_SPACE, AdminSection.POINTS, AdminSection.RECOVERY,
                AdminSection.CONTINUITY, AdminSection.DR_STATUS -> {
                    val at = "2027-01-01T08:00:00.000Z"
                    val id = "2027-01-01T08-00-00-000Z"
                    val report = when (section) {
                        AdminSection.BACKUP_SPACE -> RecoveryRecord.Space(12,1,2,10000,0,5000,20000,10,80)
                        AdminSection.POINTS -> RecoveryRecord.Point(id,false,2000,500,3)
                        AdminSection.RECOVERY -> RecoveryRecord.Job("a".repeat(32),id,"queued",at,"database")
                        AdminSection.CONTINUITY -> RecoveryRecord.Overview(at,id,null,null,id,true,null)
                        else -> RecoveryRecord.Readiness(at,24,120,true,false,listOf("offsite_not_configured"),"lab",32.0,true)
                    }
                    AdminContent(emptyList(), listOf(AdminRow("","",recovery=report)))
                }
                AdminSection.SITE_HISTORY, AdminSection.DELIVERIES, AdminSection.WEB_ERRORS,
                AdminSection.INSTALLS, AdminSection.TABLES -> {
                    val at = "2027-01-01T08:00:00.000Z"
                    val row = when (section) {
                        AdminSection.SITE_HISTORY -> AdminRow("general","",website =
                            WebsiteRecord.Revision("general", at, listOf("appName", "theme")))
                        AdminSection.DELIVERIES -> AdminRow("","",website =
                            WebsiteRecord.Delivery("a".repeat(64),"Bảo trì định kỳ","pending",at,84,0,0))
                        AdminSection.WEB_ERRORS -> AdminRow("HTTP 503","",website =
                            WebsiteRecord.ErrorCount(503,110,27,45,true))
                        AdminSection.INSTALLS -> AdminRow("PWA","",website = WebsiteRecord.Installs(212))
                        else -> AdminRow("admin.users","users",website =
                            WebsiteRecord.Table("users","page",50,25,"advanced",true))
                    }
                    AdminContent(emptyList(), listOf(row))
                }
                AdminSection.STUCK, AdminSection.LOCKS, AdminSection.TASK_STATS,
                AdminSection.COVERAGE, AdminSection.CSP -> {
                    val at = "2027-01-01T08:00:00.000Z"
                    val start = "2026-12-25T08:00:00.000Z"
                    val row = when (section) {
                        AdminSection.STUCK -> AdminRow("backup.restore", "1234567890abcdef12345678",
                            diagnostic=TaskRecord.Stalled("waiting",true,at,at))
                        AdminSection.LOCKS -> AdminRow("deploy","",diagnostic=TaskRecord.Lease(false,"active",at,""))
                        AdminSection.TASK_STATS -> AdminRow("backup","failed",diagnostic=TaskRecord.Count("failed",4))
                        AdminSection.COVERAGE -> AdminRow("BK","",diagnostic=TaskRecord.Group(20,12,4,2,0,2,0))
                        else -> AdminRow("script-src","",diagnostic=TaskRecord.Violation("report",23,start,at))
                    }
                    val summary = when (section) {
                        AdminSection.TASK_STATS -> TaskReport.Stats(start,at,430,200,420,30,955)
                        AdminSection.COVERAGE -> TaskReport.Coverage(true,false,110)
                        AdminSection.CSP -> TaskReport.Policy(325,70,50)
                        else -> TaskReport.Scan(at,false)
                    }
                    AdminContent(emptyList(), listOf(row), report=summary)
                }
                AdminSection.DB_HEALTH, AdminSection.DB_QUERIES, AdminSection.REDIS_HISTORY,
                AdminSection.REPAIRS, AdminSection.IMPORTS -> {
                    val at = "2027-01-01T08:00:00.000Z"
                    val id = "1234567890abcdef12345678"
                    val row = when (section) {
                        AdminSection.DB_HEALTH -> AdminRow("events", "", record =
                            DataRecord.Collection(8000, 2097152, 4194304, true))
                        AdminSection.DB_QUERIES -> AdminRow("orders", "", record =
                            DataRecord.Query("find", 420, 3, 122.0, 1001.2, at))
                        AdminSection.REDIS_HISTORY -> AdminRow(at, "", record =
                            DataRecord.Redis(25165824, 17, 1.2, 0, null))
                        AdminSection.REPAIRS -> AdminRow("cache_rebuild", id, record =
                            DataRecord.Repair("running", 60, at, ""))
                        else -> AdminRow(id, "", record = DataRecord.Import("failed", at,
                            "2027-01-02T08:00:00.000Z", 2, 4, 7, 3))
                    }
                    val summary = when (section) {
                        AdminSection.DB_HEALTH -> DatabaseSummary("degraded", at, 14500, 3, 1, 0)
                        AdminSection.DB_QUERIES -> DatabaseSummary("available", at, poolUsed=7, poolFailures=0)
                        else -> null
                    }
                    AdminContent(listOf(AdminRow("total","1")), listOf(row), database=summary)
                }
                AdminSection.RELEASES, AdminSection.SMOKE, AdminSection.BALANCER, AdminSection.MOBILE, AdminSection.SMTP -> {
                    val sha = "a82f" + "5".repeat(36)
                    val now = "2027-01-01T04:00:00.000Z"
                    val row = when (section) {
                        AdminSection.SMOKE -> AdminRow("Google OAuth","",release =
                            ReleaseEntry.Provider("google_oauth","stale",true,false,now,780,"b".repeat(40)))
                        AdminSection.BALANCER -> AdminRow("Worker 1","",release =
                            ReleaseEntry.Node("a","active",true,now,sha,true))
                        AdminSection.MOBILE -> AdminRow("pro.quangit.app","",release =
                            ReleaseEntry.Mobile(2,setOf(BuildConfig.PASSKEY_CERT_SHA256),setOf(BuildConfig.PASSKEY_CERT_SHA256)))
                        AdminSection.SMTP -> AdminRow("SMTP","",release = ReleaseEntry.Mail("probe","up",now,277))
                        else -> AdminRow("deploy","",release = ReleaseEntry.Build(sha,"b".repeat(40),"success",now,false,true))
                    }
                    val status = when (section) {
                        AdminSection.SMOKE -> ReleaseStatus(section,"pending","1.209.0",sha,now)
                        AdminSection.SMTP -> ReleaseStatus(section,"")
                        AdminSection.BALANCER -> ReleaseStatus(section,"available",at=now)
                        else -> ReleaseStatus(section,"","1.209.0",sha)
                    }
                    AdminContent(emptyList(),listOf(row),releaseStatus=status)
                }
                AdminSection.ZALO, AdminSection.TELEGRAM -> AdminContent(emptyList(),listOf(
                    AdminRow("Alerts","",connection = AdminConnection.Bot("Thông báo vận hành",section,
                        "a".repeat(24),true,true,true,87,200,4,"2027-01-01T04:00:00.000Z"))))
                AdminSection.MCP -> AdminContent(emptyList(),listOf(AdminRow("Statistics","",
                    connection = AdminConnection.Client("Thống kê","mcpc_"+"b".repeat(43),"reports",
                        true,true,false,"",false,40,80,320,"2027-01-01T04:00:00.000Z",""))))
                AdminSection.FACEBOOK -> AdminContent(emptyList(),listOf(AdminRow("Messenger","",
                    connection = AdminConnection.Facebook("Messenger","personal","personal","a".repeat(24),
                        true,true,true,"online",false,true,"2027-01-01T04:00:00.000Z"))))
                AdminSection.FCM -> AdminContent(emptyList(),listOf(AdminRow("Phone","",
                    connection = AdminConnection.Device("Android",false,true,"2027-01-01T04:00:00.000Z"))),
                    fcm = PushConfig(true,false,true,"2027-01-01T04:00:00.000Z",2,"rev1",true))
                AdminSection.API_HISTORY, AdminSection.TRACING -> AdminContent(emptyList(),listOf(
                    AdminRow("GET /api/shop/products","",infra = Diagnostic.Request(200,3180.2,
                        "2027-01-01T04:00:00.000Z","a".repeat(32),section == AdminSection.TRACING))))
                AdminSection.WORKERS -> AdminContent(emptyList(),listOf(AdminRow("worker-01","job-1",infra =
                    Diagnostic.Worker("busy","worker","1.2.0",true,4,"2027-01-01T04:00:00.000Z"))))
                AdminSection.CAPACITY -> AdminContent(emptyList(),listOf(AdminRow("VPS1","",infra =
                    Diagnostic.Host("available",62.4,1800000000,45000000000,"2027-01-01T04:00:00.000Z",42.5,false))))
                AdminSection.PACKAGES -> AdminContent(emptyList(),listOf(AdminRow("example","",infra =
                    Diagnostic.Dependency(true,"1.2.2","1.2.2","1.3.1","minor",false,false,false,"2027-01-01T04:00:00.000Z"))))
                AdminSection.TASKS -> AdminContent(emptyList(), listOf(AdminRow("backup.verify","",
                    infra = Infrastructure.Task("running",62.0,"2027-01-01T04:00:00.000Z","b".repeat(24)))))
                AdminSection.DOCKER -> AdminContent(emptyList(),listOf(AdminRow("worker-1","",
                    infra = Infrastructure.Container("running","worker","ismd5","healthy"))))
                AdminSection.MODULES -> AdminContent(emptyList(),listOf(AdminRow("Database","database",
                    infra = Infrastructure.Module("degraded",true,emptyList(),listOf("mail","web")))))
                AdminSection.CACHE -> AdminContent(emptyList(),listOf(AdminRow("catalog","",
                    infra = Infrastructure.Cache(109,500,420,55,false))))
                AdminSection.RETENTION -> AdminContent(emptyList(),listOf(AdminRow("audit","",
                    infra = Infrastructure.Policy("audit",90,"default",83,4500000,2,"2026-10-03T04:00:00.000Z"))))
                AdminSection.OUTBOX, AdminSection.WEBHOOKS, AdminSection.TRASH, AdminSection.EVENTS, AdminSection.LOGS -> {
                    val sample = ActivityEntry(section, "b".repeat(24), "failed", "2027-01-01T04:00:00.000Z", "order.created",
                        "c".repeat(24), correlation = "a".repeat(24), attempts = 2, actionable = true)
                    val row = when (section) {
                        AdminSection.TRASH -> sample.copy(id="003d3949-872c-45b7-8705-f6945cb059d4",source="core.products",
                            name="Báo cáo tháng",correlation="",attempts=null)
                        AdminSection.WEBHOOKS -> sample.copy(http=503)
                        AdminSection.LOGS -> sample.copy(name="GET",source="web",state="error",http=500,
                            requestId="req.8354",correlation="",attempts=null)
                        AdminSection.OUTBOX -> sample.copy(name="order",source="",correlation="")
                        else -> sample.copy(state="",source="core",requestId="req.8354",attempts=null)
                    }
                    AdminContent(emptyList(), listOf(AdminRow(row.id,"",activity=row)))
                }
                AdminSection.SYSTEM -> AdminContent(emptyList(), listOf(
                    AdminRow("", "", monitor = MonitorRecord.Health("warning", "2027-01-01T01:00:00.000Z", listOf(
                        HealthReading("disk","warning",91.2,90.0), HealthReading("memory","ok",48.0,85.0))))))
                AdminSection.STORAGE -> AdminContent(listOf(AdminRow("files","162"), AdminRow("bytes","43000000")),
                    listOf(AdminRow("images/products", "", monitor = MonitorRecord.Space(135,35000000,43000000,true))))
                AdminSection.SECURITY -> AdminContent(emptyList(), listOf(
                    AdminRow("traffic.spike","",monitor = MonitorRecord.Security("192.0.2.1", "suspicious","2027-01-01T01:00:00.000Z",56,false))))
                AdminSection.EMAILS -> AdminContent(emptyList(), listOf(
                    AdminRow("a".repeat(24),"",monitor = MonitorRecord.Mail("sent","accepted","delivered","2027-01-01T01:00:00.000Z",1,0))))
                AdminSection.MIGRATIONS -> AdminContent(emptyList(), listOf(
                    AdminRow("catalog_index","",monitor = MonitorRecord.Migration("applied",false,true,130,"2027-01-01T01:00:00.000Z"))))
                AdminSection.USERS -> AdminContent(listOf(AdminRow("total", "3")), emptyList(), users = people)
                AdminSection.SITE -> AdminContent(listOf(AdminRow("appName", "ISMD5"),
                    AdminRow("language", "vi")), emptyList(), sitePreferences = SitePreferences(
                    "ISMD5", "Trang chủ ISMD5", "system", "skeleton", "vi"),
                    clock=SiteClock("Asia/Ho_Chi_Minh","DD/MM/YYYY HH:mm:ss","a".repeat(64)))
                AdminSection.SEO -> AdminContent(listOf(AdminRow("revision", "12"),
                    AdminRow("publishedRevision", "11")), emptyList(), seoDraft = SeoDraftSummary(
                    12, 11, "ISMD5", "Tin tức và hướng dẫn sử dụng dịch vụ."))
                AdminSection.ORDERS -> AdminContent(listOf(AdminRow("total", "24")),
                    listOf(AdminRow("DH-00124", "", order = exampleOrder), AdminRow("DH-00123", "", order =
                        exampleOrder.copy(order = exampleOrder.order.copy(id = "4".repeat(24),
                            status = "refunded", reference = "DH-00123")))), hasNext = true)
                AdminSection.PRODUCTS -> AdminContent(emptyList(), listOf(
                    AdminRow(exampleProduct.name, "", product = exampleProduct),
                    AdminRow("Bộ mẫu hóa đơn", "", product = exampleProduct.copy(id = "5".repeat(24),
                        sku = "invoice", name = "Bộ mẫu hóa đơn", kind = "digital", price = 50000, active = false,
                        description = "Các mẫu hóa đơn có thể chỉnh sửa."))))
                AdminSection.INCIDENTS -> AdminContent(emptyList(), listOf(
                    AdminRow(sampleIncident.title, "", sampleIncident.id, desk = sampleIncident)))
                AdminSection.JOBS -> AdminContent(listOf(AdminRow("total", "2")), listOf(
                    AdminRow(sampleJob.title, "", sampleJob.id, desk = sampleJob),
                    AdminRow("Sao lưu định kỳ", "Hoàn tất", "b".repeat(24))))
                else -> AdminContent(emptyList(), emptyList())
            },
            busy=false,failed=false,select=select,changePage={},retry={},refreshSession={},logout={},
            changeSiteName={},updateSitePreferences={},saveSeoDraft={_,_->},updateAnnouncement={},
            userQuery="",selectedUser=null,userActivity=null,userActivityError=false,
            searchUsers={},selectUser={},backToUsers={},retryUserActivity={},canWriteUsers=false,
            currentUserId="1".repeat(24),updateUser={_,_->})
    }
    private val notices = NativeInbox(listOf(
        NativeNotice("1".repeat(24), "security", "Đăng nhập từ thiết bị mới",
            "Kiểm tra hoạt động đăng nhập của bạn.", false, "10:32 · 26/12/2026"),
        NativeNotice("2".repeat(24), "system", "Bảo trì định kỳ",
            "Dịch vụ đã hoạt động trở lại.", true, "09:15 · 26/12/2026")
    ), 1, null)

    private fun shopFixture(screen: String): AuthUi {
        val owner = "1".repeat(24)
        val id = "2".repeat(24)
        val hash = "b".repeat(64)
        val cart = Cart.from(Json.parseToJsonElement("""{"userId":"$owner","currency":"VND","revision":2,
            "quoteHash":"$hash","limitsExceeded":false,"available":true,"total":225000,"items":[
            {"productId":"$id","name":"Gói báo cáo nâng cao","kind":"service","price":125000,"quantity":1,"subtotal":125000,"available":true},
            {"productId":"$owner","name":"Bộ mẫu hóa đơn","kind":"digital","price":50000,"quantity":2,"subtotal":100000,"available":true}]}""").jsonObject, owner)
        val at = "2026-12-26T08:15:00.000Z"
        val first = ShopProduct(id,"reports-30","Gói báo cáo nâng cao","Xem và xuất báo cáo theo từng tháng.","service",125000,30)
        val second = ShopProduct(owner,"invoice","Bộ mẫu hóa đơn","Các mẫu hóa đơn có thể chỉnh sửa.","digital",50000,0)
        val category = TicketCategory("account", "Tài khoản", "Account")
        val page = when (screen) {
            "purchases" -> Portal.ORDERS
            else -> Portal.valueOf(screen.uppercase())
        }
        val rows = when (page) {
            Portal.PRODUCTS -> listOf(first, second).map { AccountRow(it.name, it.sku, it.price, product = it) }
            Portal.ORDERS -> listOf(AccountRow("ORD-00124", at, 225000, orderId = id, status = "fulfilled"),
                AccountRow("ORD-00123", at, 50000, orderId = owner, status = "refunded"))
            Portal.DEPOSITS -> listOf(AccountRow("NAP-0024", at, 500000, status = "pending",
                deposit = Deposit(id,"NAP-0024","pending",500000,at,"Mã tham chiếu trong nội dung chuyển khoản.","","")))
            Portal.WALLET -> listOf(AccountRow("ORD-00124", at, 225000, status = "debit", balanceAfter = 1250000),
                AccountRow("NAP-0023", at, 500000, status = "credit", balanceAfter = 1475000))
            Portal.AFFILIATE -> listOf(AccountRow("ORD-00118", at, 25000, status = "available",
                commission = Commission(id,"ORD-00118",25000,"available",null,null,"")))
            Portal.SUPPORT -> listOf(AccountRow("Kiểm tra đơn hàng",at,ticketId = id,status = "working"),
                AccountRow("Cài đặt thông báo",at,ticketId = owner,status = "resolved"))
            else -> emptyList()
        }
        val account = AccountUi(loaded = true, cart = cart, balance = 1250000, unread = 2,
            rules = DepositRules(true, 10000, 50000000, 24, "Nội dung chuyển khoản theo mã được cấp."),
            categories = listOf(category, TicketCategory("orders","Đơn hàng","Orders"), TicketCategory("other","Khác","Other")),
            referral = ReferralSummary(owner, 39, 8, 0, 18000, 25000),
            addons = listOf(MyAddon("json-tools","Công cụ JSON","Định dạng, thu gọn và sắp xếp khóa JSON.","1.2.0",true,true),
                MyAddon("qr-studio","Tạo mã QR","Tạo mã từ văn bản hoặc đường dẫn.","1.0.0",true,false),
                MyAddon("url-codec","URL","Mã hóa và giải mã thành phần URL.","1.0.0",false,false)),
            page = if (page.list != null) AccountPage(rows, null) else null)
        return AuthUi(screen = Screen.SESSION, session = SessionSnapshot.Verified(owner, AdminAccess(true, setOf("*"))),
            portal = page, account = account, draft = TicketDraft(category, "Kiểm tra đơn hàng", "Tôi cần hỗ trợ xem lại đơn hàng gần nhất."))
    }

    private fun capture(mode: String) {
        val vm = AuthViewModel(activity.application)
        NativeAppearance(activity).save(mode, DEFAULT_ACCENT)
        val controller = NativeUpdateController(activity)
        var screen by mutableStateOf("login")
        val release = UpdateManifest(17, "0.7.0", "https://updates.example.org/update.apk",
            "a".repeat(64), 45298483, changes = mapOf("features" to listOf("Giao diện quản trị và hộp thư mới")))
        activity.setContent {
            NativeTheme {
                Assert.assertEquals(MaterialTheme.colorScheme.onBackground, LocalContentColor.current)
                when (screen) {
                    "dashboard" -> DashboardFixture()
                    "catalog" -> DashboardFixture(section = AdminSection.PRODUCTS)
                    "json" -> LocalToolPanel(LocalTool.JSON, "Công cụ JSON", {}, """{"id":124,"name":"Gói báo cáo","active":true}""")
                    "qr" -> LocalToolPanel(LocalTool.CODE, "Tạo mã QR", {}, "https://example.org/")
                    "products", "purchases", "cart", "deposits", "wallet", "support", "new_ticket", "affiliate", "addons" ->
                        AuthScreen(shopFixture(screen), vm, "vi") {}
                    "site_history", "deliveries", "web_errors", "installs", "tables",
                    "stuck", "locks", "task_stats", "coverage", "csp",
                    "db_health", "db_queries", "redis_history", "repairs", "imports",
                    "releases", "smoke", "balancer", "smtp", "mobile",
                    "zalo", "telegram", "facebook", "mcp", "fcm",
                    "api_history", "tracing", "workers", "capacity", "packages",
                    "tasks", "docker", "modules", "cache", "retention" -> DashboardFixture(section = AdminSection.valueOf(screen.uppercase()))
                    "admin_security" -> DashboardFixture(section = AdminSection.SECURITY)
                    "outbox", "webhooks", "logs", "events", "trash" -> DashboardFixture(section = AdminSection.valueOf(screen.uppercase()))
                    "users", "site", "seo", "orders", "jobs", "incidents", "system", "emails", "migrations", "storage" ->
                        DashboardFixture(section = AdminSection.valueOf(screen.uppercase()))
                    "settings" -> CompositionLocalProvider(LocalNativeUpdates provides controller) {
                        Box(Modifier.fillMaxSize().morpheBackdrop(), contentAlignment = Alignment.Center) {
                            AppearancePanel("ISMD5") {}
                        }
                    }
                    "device", "action", "email_required" -> {
                        val methods = AdminVerification(passkey = false, twoFactor = true)
                        val (page, session) = when (screen) {
                            "device" -> Screen.ADMIN_DEVICE to SessionSnapshot.AdminVerificationRequired(methods)
                            "action" -> Screen.ADMIN_ACTION to SessionSnapshot.Verified("fixture", AdminAccess(true, setOf("*")))
                            else -> Screen.VERIFY to SessionSnapshot.EmailVerificationRequired
                        }
                        AuthScreen(AuthUi(screen = page, session = session, adminVerification = methods), vm, "vi") {}
                    }
                    "guest", "home", "profile", "security", "passkeys", "approval", "preferences" -> {
                        val device = LoginDevice("a".repeat(24), "192.0.2.5", "Android · Chrome", "10:08", "10:18")
                        val account = AccountUi(loaded = true, profile = Profile("fixture", "Minh Anh", "demo", "demo@example.org", true),
                            home = HomeSummary(1250000, 2, 50000, 6, 9, emptyList()), unread = 3, hasApproval = true,
                            security = LoginSecurity(true,true,true,listOf(device),listOf(device.copy(current = true)),false),
                            preferences = NotificationPrefs(listOf("account","messages","system","addons").associateWith {
                                NotificationChannels(true,false,true) }))
                        val page = Portal.entries.find { it.name.lowercase() == screen } ?: Portal.HOME
                        val state = AuthUi(screen = if (screen == "approval") Screen.CHALLENGE else Screen.SESSION,
                            session = if (screen in listOf("guest","approval")) SessionSnapshot.Guest else
                                SessionSnapshot.Verified("fixture", AdminAccess(true, setOf("*"))),
                            registrationEnabled = true, passkeyAvailable = true, portal = page, account = account,
                            publicHome = PublicHome("Quang", "", listOf("SMS","Email","Facebook","Zalo").map { Contact(it, "") }),
                            challengeKind = ChallengeKind.APPROVAL)
                        AuthScreen(state, vm, "vi") {}
                    }
                    "inbox" -> InboxContent(notices, false, false, {}, {}, {}, {})
                    "download", "installing", "available" -> NativeUpdateScreen("ISMD5", "0.6.1",
                        NativeUpdateState(if (screen == "download") "downloading" else screen, release, 29239528),
                        {}, {}, {}, {})
                    else -> {
                        val selected = Screen.valueOf(screen.uppercase())
                        val state = AuthUi(screen = selected, siteName = "ISMD5", registrationEnabled = true,
                            session = if (selected == Screen.SESSION) SessionSnapshot.Verified(
                                "fixture", AdminAccess(false, emptySet())) else SessionSnapshot.Guest,
                            challengeKind = ChallengeKind.TWO_FACTOR)
                        AuthScreen(state, vm, "vi") {}
                    }
                }
            }
        }
        for (name in listOf("login", "register", "forgot", "reset", "verify", "challenge", "change",
            "session", "captcha", "connect", "connect_error", "dashboard", "users", "inbox", "download",
            "installing", "available", "settings", "site", "seo", "orders", "jobs", "incidents", "email_required", "device", "action",
            "guest", "home", "profile", "security", "passkeys", "approval", "preferences",
            "products", "purchases", "cart", "deposits", "wallet", "support", "new_ticket", "affiliate", "addons",
            "catalog", "json", "qr", "admin_security", "system", "emails", "migrations", "storage",
            "site_history", "deliveries", "web_errors", "installs", "tables",
            "stuck", "locks", "task_stats", "coverage", "csp",
            "db_health", "db_queries", "redis_history", "repairs", "imports",
            "releases", "smoke", "balancer", "smtp", "mobile",
            "zalo", "telegram", "facebook", "mcp", "fcm",
            "api_history", "tracing", "workers", "capacity", "packages",
            "outbox", "webhooks", "logs", "events", "trash", "docker", "modules", "tasks", "retention", "cache")) {
            compose.runOnIdle {screen=name}
            compose.waitForIdle()
            if (name == "login") compose.onNodeWithText(activity.getString(R.string.forgot)).assertIsDisplayed()
            if (name == "dashboard") compose.onNodeWithText("1,284").assertIsDisplayed()
            if (name == "json" || name == "qr") {
                val action = if (name == "json") R.string.tool_format else R.string.tool_qr
                compose.onNode(hasText(activity.getString(action)) and hasClickAction()).performClick()
                val result = if (name == "qr") hasContentDescription(activity.getString(R.string.tool_qr))
                    else hasText(activity.getString(R.string.tool_result))
                compose.waitUntil(10000) { compose.onAllNodes(result).fetchSemanticsNodes().isNotEmpty() }
                compose.waitForIdle()
            }
            val view=activity.window.decorView
            val bitmap=android.graphics.Bitmap.createBitmap(view.width,view.height,android.graphics.Bitmap.Config.ARGB_8888)
            compose.runOnIdle {view.draw(android.graphics.Canvas(bitmap))}
            Assert.assertTrue(bitmap.width>0 && bitmap.height>0)
            val target=File("build/reports/morphe-ui/$mode-$name.png")
            target.parentFile!!.mkdirs()
            target.outputStream().use {bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}
        }
    }
    @Test fun sixCellsHaveOneEditableFieldAndPreserveRecoveryCodes() {
        var code by mutableStateOf("")
        activity.setContent { NativeTheme { VerificationCode(code, true, true) { code = it } } }
        compose.onNode(hasSetTextAction()).performTextReplacement("012-345")
        compose.runOnIdle { Assert.assertEquals("012345", code) }
        compose.onNode(hasSetTextAction()).performTextReplacement("ABCD-EFGH")
        compose.runOnIdle { Assert.assertEquals("ABCD-EFGH", code) }
        Assert.assertNull(normalizedCode("ABCD-EFGH", false))
        Assert.assertFalse(validCode("12345"))
        Assert.assertFalse(validCode("1234567"))
    }
    @Test fun cartRequiresConfirmationAndCanCancelWithoutPaying() {
        val vm = AuthViewModel(activity.application)
        val ui = shopFixture("cart")
        activity.setContent { NativeTheme { AuthScreen(ui, vm, "vi") {} } }
        compose.onNodeWithText(activity.getString(R.string.pay_wallet)).performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).assertIsDisplayed()
        compose.onNodeWithText(activity.getString(R.string.admin_cancel)).performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.pay_wallet)).assertIsDisplayed()
    }

    @Test fun paymentReviewCannotApproveWithoutReasonAndReceipt() {
        val pending = PendingReview(AdminSection.DEPOSITS, "1".repeat(24), "D-1", 5000, "Demo", "")
        var approved = 0
        activity.setContent { NativeTheme {
            MorphePanel {
                ReviewControls(pending, false) { _, accept, reason, checked ->
                    if (accept && checked && reason == "matched") approved++
                }
            }
        } }
        compose.onNodeWithText(activity.getString(R.string.review_accept)).performClick()
        val button = hasText(activity.getString(R.string.review_accept)) and hasClickAction()
        compose.onNode(button).assertIsNotEnabled()
        compose.onNode(hasSetTextAction()).performTextInput("matched")
        compose.onNode(button).assertIsNotEnabled()
        compose.onNode(isToggleable()).performClick()
        compose.onNode(button).performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).assertIsDisplayed()
        Assert.assertEquals(0, approved)
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(1, approved) }
    }

    @Test fun refundsRequireWriteAccessReasonAndExplicitConfirmation() {
        var write by mutableStateOf(false)
        var approved = 0
        activity.setContent { NativeTheme {
            MorphePanel {
                val grants = if (write) setOf("commerce.read", "commerce.write") else setOf("commerce.read")
                OrderReview(exampleOrder, AdminAccess(true, grants), false) { order, reason ->
                    if (order == exampleOrder && reason == "test") approved++
                }
            }
        } }
        compose.onNodeWithText(activity.getString(R.string.order_details)).performClick()
        val submit = hasText(activity.getString(R.string.order_refund)) and hasClickAction()
        compose.onNode(submit).assertDoesNotExist()
        compose.runOnIdle { write = true }
        compose.onNode(submit).assertIsNotEnabled()
        compose.onNode(hasSetTextAction()).performTextInput(" test ")
        compose.onNode(submit).performClick()
        compose.runOnIdle { Assert.assertEquals(0, approved) }
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(1, approved) }
    }

    @Test fun movingAListingToTrashNeedsBothGrantsAndConfirmation() {
        var trash by mutableStateOf(false)
        var submitted: AdminDrill? = null
        val listing = exampleProduct.copy(active=false,sales=0)
        activity.setContent { NativeTheme { MorphePanel {
            val grants = setOf("commerce.read","commerce.write") + if (trash) setOf("trash.write") else emptySet()
            CatalogTools(AdminAccess(true,grants),false,{ submitted=it },item=listing)
        } } }
        val move = hasClickAction() and hasText(activity.getString(R.string.catalog_archive))
        compose.onNode(move).assertDoesNotExist()
        compose.runOnIdle { trash = true }
        compose.onNode(move).performClick()
        compose.runOnIdle { Assert.assertNull(submitted) }
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.ArchiveListing(item=listing),submitted) }
    }

    @Test fun catalogEditorValidatesPriceBeforeConfirmation() {
        var price = 0L
        activity.setContent { NativeTheme {
            MorphePanel {
                ProductReview(exampleProduct, AdminAccess(true, setOf("*")), false) { _, _, value, _ -> price = value }
            }
        } }
        compose.onNodeWithText(activity.getString(R.string.edit_product)).performClick()
        val save = compose.onNodeWithText(activity.getString(R.string.appearance_save))
        save.assertIsNotEnabled()
        val field = compose.onAllNodes(hasSetTextAction())[1]
        field.performTextReplacement("0")
        save.assertIsNotEnabled()
        field.performTextReplacement("50000")
        save.performClick()
        compose.runOnIdle { Assert.assertEquals(0L, price) }
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(50000L, price) }
    }

    @Test fun batchSummaryDrillsIntoSelectedDeliveryStatus() {
        var sent: AdminDrill? = null
        val batch = "b".repeat(24)
        val report = MailBatchSummary(4,1,3,true,mapOf("failed" to 3L))
        activity.setContent { NativeTheme {
            MailBatchDialog(DrillResult.MailSummary(batch,report),false) { sent=it }
        } }
        compose.onNodeWithText(activity.getString(deskLabel("failed"))+" · 3").performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.Recipients(batch,state="failed"),sent) }
    }

    @Test fun defenseSummaryOnlyRequestsTheSelectedReport() {
        var sent: AdminDrill? = null
        activity.setContent { NativeTheme { MorphePanel { DefensePanel(false) { sent=it } } } }
        compose.onNodeWithText(activity.getString(R.string.def_title)).performClick()
        compose.runOnIdle { Assert.assertNull(sent) }
        compose.onNodeWithText(activity.getString(R.string.def_traffic)).performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.Defense(DefenseView.TRAFFIC),sent) }
    }

    @Test fun webhookPeriodKeepsExistingFilters() {
        val filter = DeskFilter("order","failed",hookTarget=HookTarget("b".repeat(24),"Store"))
        var submitted: DeskFilter? = null
        activity.setContent { NativeTheme { MorphePanel {
            HookPanel(filter,false,{ submitted=it },{})
        } } }
        compose.onNodeWithText(activity.getString(R.string.hook_recent)).performClick()
        compose.runOnIdle { Assert.assertEquals(filter.copy(hookDay=true),submitted) }
    }

    @Test fun staleTranslationDraftCannotBePublished() {
        val language = SettingEntry.Language("fr","French",true,false,1,1,0,"builtin",3,"review")
        val line = DraftLine("app.title","Trang chính","Accueil","Page principale")
        val draft = LanguageDraft("fixture",listOf(line),false)
        var sent: AdminDrill? = null
        activity.setContent { NativeTheme {
            TranslationReview(DrillResult.DraftPage(language,draft),false) { sent=it }
        } }
        compose.onNodeWithText(activity.getString(R.string.tr_publish)).assertIsNotEnabled()
        compose.onNodeWithText(activity.getString(R.string.tr_discard)).performScrollTo().performClick()
        compose.runOnIdle { Assert.assertNull(sent) }
        compose.onNodeWithText(activity.getString(R.string.admin_cancel)).performClick()
        compose.runOnIdle { Assert.assertNull(sent) }
    }

    @Test fun languageVisibilityRequiresWriteAccessAndConfirmation() {
        var canWrite by mutableStateOf(false)
        var sent: AdminDrill? = null
        val item = SettingEntry.Language("fr","French",true,false,5,0,0,"builtin",1,"manual",false,true)
        activity.setContent { NativeTheme { MorphePanel {
            val access = AdminAccess(true,setOf(if (canWrite) "languages.write" else "languages.read"))
            LanguageTools(item,access,false) { sent=it }
        } } }
        val hide = hasClickAction() and hasText(activity.getString(R.string.lang_hide))
        compose.onNode(hide).assertDoesNotExist()
        compose.runOnIdle { canWrite=true }
        compose.onNode(hide).performClick()
        compose.runOnIdle { Assert.assertNull(sent) }
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.ChangeLanguage(item,LanguageChange.HIDE),sent) }
    }

    @Test fun cronPreviewUsesTheVisibleScheduleOnly() {
        val plan = CronPlan("weekly","UTC","08:00",86400L,listOf(1,3),"")
        val job = Insight.Schedule("b".repeat(24),false,"idle","","http",plan)
        var command: AdminDrill? = null
        activity.setContent { NativeTheme { MorphePanel {
            CronDetails(job,false) { command=it }
        } } }
        compose.onNodeWithText(activity.getString(R.string.clock_forecast)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.clock_details)).performClick()
        compose.onNodeWithText(activity.getString(R.string.clock_forecast)).performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.Forecast(job),command) }
    }

    @Test fun incidentClaimRequiresWriteAndConfirmation() {
        var allowed by mutableStateOf(false)
        var claims = 0
        activity.setContent { NativeTheme { MorphePanel {
            val grants = if (allowed) setOf("incidents.read", "incidents.write") else setOf("incidents.read")
            DeskReview(sampleIncident, AdminAccess(true, grants), "1".repeat(24), false) { _, action ->
                if (action == DeskAction.CLAIM) claims++
            }
        } } }
        val claim = activity.getString(R.string.desk_claim)
        compose.onNodeWithText(claim).assertDoesNotExist()
        compose.runOnIdle { allowed = true }
        compose.onNodeWithText(claim).performClick()
        compose.runOnIdle { Assert.assertEquals(0, claims) }
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(1, claims) }
    }

    @Test fun qrContainsOnlyTheExactUtf8Input() {
        val text = "Mã đặt hàng • #124"
        val bytes = java.io.ByteArrayOutputStream()
        Assert.assertTrue(qrBitmap(text).compress(android.graphics.Bitmap.CompressFormat.PNG, 100, bytes))
        val bmp = requireNotNull(android.graphics.BitmapFactory.decodeByteArray(bytes.toByteArray(), 0, bytes.size()))
        val pixels = IntArray(bmp.width * bmp.height)
        bmp.getPixels(pixels, 0, bmp.width, 0, 0, bmp.width, bmp.height)
        val source = com.google.zxing.RGBLuminanceSource(bmp.width, bmp.height, pixels)
        val binary = com.google.zxing.BinaryBitmap(com.google.zxing.common.HybridBinarizer(source))
        Assert.assertEquals(text, com.google.zxing.MultiFormatReader().decode(binary).text)
    }

    @Test fun persistedNetworkJobDeclaresBothAndroidPermissions() {
        val info = activity.packageManager.getPackageInfo(activity.packageName,
            android.content.pm.PackageManager.PackageInfoFlags.of(android.content.pm.PackageManager.GET_PERMISSIONS.toLong()))
        val declared = info.requestedPermissions.orEmpty().toSet()
        Assert.assertTrue(android.Manifest.permission.FOREGROUND_SERVICE_SPECIAL_USE in declared)
        Assert.assertTrue(android.Manifest.permission.ACCESS_NETWORK_STATE in declared)
        Assert.assertTrue(android.Manifest.permission.RECEIVE_BOOT_COMPLETED in declared)
    }

    @Test fun deviceNoticesDoNotLeakContentOrFollowAnAccountSwitch() {
        val user = "7".repeat(24)
        val manager = activity.getSystemService(android.app.NotificationManager::class.java)
        Shadows.shadowOf(activity.application).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        DeviceInbox.foreground(activity, false)
        try {
            Assert.assertTrue(DeviceInbox.enable(activity, user, NativeInbox(emptyList(), 0, null)))
            val sub = requireNotNull(DeviceInbox.subscription(activity))
            Assert.assertTrue(DeviceInbox.target(activity, sub.generation, user))
            Assert.assertFalse(DeviceInbox.target(activity, sub.generation, "someone"))
            DeviceInbox.deliver(activity, sub, notices)
            val posted = manager.activeNotifications.single().notification
            Assert.assertEquals(android.app.Notification.VISIBILITY_SECRET, posted.visibility)
            Assert.assertEquals(activity.getString(R.string.device_new),
                posted.extras.getCharSequence(android.app.Notification.EXTRA_TEXT).toString())
            DeviceInbox.foreground(activity, true)
            Assert.assertNull(DeviceInbox.subscription(activity))
            DeviceInbox.foreground(activity, false)
            DeviceInbox.deliver(activity, sub, notices)
            Assert.assertTrue(manager.activeNotifications.isEmpty())
            DeviceInbox.reconcile(activity, "8".repeat(24))
            Assert.assertFalse(DeviceInbox.enabled(activity, user))
            Assert.assertNull(DeviceInbox.subscription(activity))
            Assert.assertTrue(DeviceInbox.enable(activity, user, NativeInbox(emptyList(), 0, null)))
            DeviceInbox.deliver(activity, sub, notices)
            Assert.assertTrue(manager.activeNotifications.isEmpty())
            DeviceInbox.deliver(activity, requireNotNull(DeviceInbox.subscription(activity)), null)
            Assert.assertNull(DeviceInbox.subscription(activity))
        } finally { DeviceInbox.disable(activity) }
    }

    @Test fun lightScreens()=capture("light")
    @Test fun darkScreens()=capture("dark")
    @Test fun allAdminSectionsRenderTheirOwnHeading() {
        var current by mutableStateOf(AdminSection.OVERVIEW)
        activity.setContent { NativeTheme { DashboardFixture(section = current) } }
        for (section in AdminSection.entries) {
            compose.runOnIdle { current = section }
            val heading = SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.Heading)
            compose.onNode(heading and hasText(activity.getString(sectionLabel(section)))).assertIsDisplayed()
        }
    }

    @Test fun newPasswordHintsCountCodePointsAndUtf8Bytes() {
        Assert.assertFalse(PasswordCriteria("a".repeat(8) + "🍉").valid)
        Assert.assertTrue(PasswordCriteria("a".repeat(9) + "🍉").valid)
        Assert.assertFalse(PasswordCriteria("abcdefghij").valid)
        Assert.assertTrue(PasswordCriteria("ệ".repeat(23) + "2ab").valid)
        Assert.assertFalse(PasswordCriteria("ệ".repeat(24) + "2").valid)
    }

    @Test fun inboxFilterKeepsTheSelectedReadOperation() {
        var marked: String? = null
        activity.setContent {
            NativeTheme { InboxContent(notices, false, false, {}, {}, {}) { marked = it } }
        }
        compose.onNodeWithText(activity.getString(R.string.inbox_filter_unread)).performClick()
        compose.onNodeWithText(notices.items.last().title).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.inbox_read)).performScrollTo().performClick()
        Assert.assertEquals(notices.items.first().id, marked)
    }

    @Test @Config(qualifiers = "en-w320dp-h568dp-xhdpi")
    fun narrowDashboardOnlyNavigatesToPermittedSections() {
        var selected: AdminSection? = null
        activity.setContent {
            NativeTheme { DashboardFixture(AdminAccess(true, setOf("users.read"))) { selected = it } }
        }
        compose.onNodeWithText(activity.getString(R.string.admin_orders)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.admin_analytics)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.admin_group_operations)).assertDoesNotExist()
        compose.onAllNodesWithText(activity.getString(R.string.admin_users)).onFirst().performClick()
        Assert.assertEquals(AdminSection.USERS, selected)
    }

    @Test @Config(qualifiers = "en-w320dp-h568dp-xhdpi")
    fun loginRemainsUsableOnSmallScreens() {
        val vm = AuthViewModel(activity.application)
        activity.setContent { NativeTheme { AuthScreen(AuthUi(screen = Screen.LOGIN,
            siteName = "A long name for a website", registrationEnabled = true), vm, "en") {} } }
        compose.onNodeWithContentDescription(activity.getString(R.string.show_password)).performScrollTo().performClick()
        compose.onNodeWithContentDescription(activity.getString(R.string.hide_password)).assertExists()
        compose.onNodeWithText(activity.getString(R.string.login)).performScrollTo().assertIsNotEnabled()
        compose.onNodeWithText(activity.getString(R.string.register)).performScrollTo().assertIsDisplayed()
    }

    @Test fun registrationRequiresExplicitConsentAndShowsThePolicy() {
        val vm = AuthViewModel(activity.application)
        var target = ""
        activity.setContent {
            NativeTheme { AuthScreen(AuthUi(screen = Screen.REGISTER, registrationEnabled = true), vm, "vi") { target = it } }
        }
        val consent = compose.onNodeWithText(activity.getString(R.string.privacy_consent))
        consent.performScrollTo().assertIsOff()
        val button = compose.onNode(hasText(activity.getString(R.string.register)) and hasClickAction())
        for ((label, value) in listOf(R.string.name to "Demo", R.string.email to "demo@example.org",
            R.string.password to "Example 678", R.string.confirm_password to "Example 678")) {
            compose.onNodeWithContentDescription(activity.getString(label)).performScrollTo().performTextInput(value)
        }
        button.performScrollTo().assertIsNotEnabled()
        compose.onNodeWithText(activity.getString(R.string.privacy_open)).performScrollTo().performClick()
        Assert.assertEquals("https://${BuildConfig.SITE_HOST}/privacy", target)
        consent.performScrollTo().performClick().assertIsOn()
        button.performScrollTo().assertIsEnabled()
    }

    @Test fun guestCannotResendOrRegisterWhenClosed() {
        val vm = AuthViewModel(activity.application)
        var page by mutableStateOf(Screen.LOGIN)
        activity.setContent { NativeTheme { AuthScreen(AuthUi(screen = page), vm, "vi") {} } }
        compose.onNodeWithText(activity.getString(R.string.register)).assertDoesNotExist()
        compose.runOnIdle { page = Screen.VERIFY }
        compose.onNodeWithText(activity.getString(R.string.resend)).assertDoesNotExist()
    }

    @Test fun previewDoesNotPersistUntilSaved() {
        NativeAppearance(activity).save("light", DEFAULT_ACCENT)
        activity.setContent { NativeTheme { NativeSettingsButton("ISMD5") } }
        compose.onNodeWithContentDescription(activity.getString(R.string.native_settings)).performClick()
        compose.onNodeWithText(activity.getString(R.string.appearance_dark)).performClick()
        Assert.assertEquals("light", NativeAppearance(activity).mode)
        compose.onNodeWithText(activity.getString(R.string.appearance_save)).performScrollTo().performClick()
        Assert.assertEquals("dark", NativeAppearance(activity).mode)
    }

    @Test fun permissionsHideUnavailableBottomDestinations() {
        activity.setContent {NativeTheme {DashboardFixture(AdminAccess(true,emptySet()))}}
        compose.onNodeWithText(activity.getString(R.string.admin_group_operations)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.admin_group_website)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.admin_group_business)).assertDoesNotExist()
    }

    @Test fun statusChangeRequiresExplicitSelectionAndConfirmation() {
        var change: AdminDrill? = null
        activity.setContent { NativeTheme { Column { IncidentTransition(sampleIncident, false) { change = it } } } }
        compose.onNodeWithText(activity.getString(R.string.ops_transition)).performClick()
        val review = compose.onNodeWithText(activity.getString(R.string.ops_review))
        review.assertIsNotEnabled()
        compose.onNodeWithText(activity.getString(R.string.desk_investigating)).performClick()
        review.performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_cancel)).performClick()
        compose.runOnIdle { Assert.assertNull(change) }
        review.performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals("investigating", (change as AdminDrill.Transition).state) }
    }

    @Test fun healthHistoryShowsWarningsBeforeExpandingOtherReadings() {
        activity.setContent { NativeTheme { DashboardFixture(section = AdminSection.SYSTEM) } }
        compose.onNodeWithText(activity.getString(R.string.mon_disk)).assertExists()
        compose.onNodeWithText(activity.getString(R.string.mon_memory)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.mon_more)).performScrollTo().performClick()
        compose.onNodeWithText(activity.getString(R.string.mon_memory)).assertExists()
    }

    @Test fun localFileResultsOnlyShowNamesAndSupportSearch() {
        val query = AdminDrill.Files("images")
        val data = DrillResult.Files(query, listOf(StoredFile("product.png", 300, "2027-01-01T00:00:00.000Z")),true)
        var next: AdminDrill? = null
        activity.setContent { NativeTheme { FileListScreen(data, false, PaddingValues()) { next = it } } }
        compose.onNodeWithText("product.png").assertIsDisplayed()
        compose.onNode(hasSetTextAction()).performTextInput("product")
        compose.onNodeWithText(activity.getString(R.string.find_now)).performClick()
        compose.runOnIdle { Assert.assertEquals(query.copy(search = "product"), next) }
    }

    @Test fun outboxRetryNeedsGrantAndSeparateConfirmation() {
        var allowed by mutableStateOf(false)
        val mail = ActivityEntry(AdminSection.OUTBOX, "b".repeat(24),"failed","",actionable=true)
        var command: AdminDrill? = null
        activity.setContent { NativeTheme { MorphePanel {
            val grant = if (allowed) "email.write" else "email.read"
            ActivityCard(mail,AdminAccess(true,setOf(grant)),false) { command = it }
        } } }
        val retry = compose.onNodeWithText(activity.getString(R.string.act_again))
        retry.assertDoesNotExist()
        compose.runOnIdle { allowed = true }
        retry.performClick()
        compose.onNodeWithText(activity.getString(R.string.act_duplicate)).assertIsDisplayed()
        compose.runOnIdle { Assert.assertNull(command) }
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.Change(mail,ActivityChange.RETRY_MAIL),command) }
    }

    @Test fun retentionEditorConfirmsNewDaysAndRejectsInvalidBounds() {
        val policy = Infrastructure.Policy("audit",90,"default",null,null,null,"")
        var result: AdminDrill? = null
        activity.setContent { NativeTheme { MorphePanel {
            InfrastructureCard(AdminRow("audit","",infra=policy), AdminAccess(true,setOf("retention.write")),false) { result = it }
        } } }
        compose.onNodeWithText(activity.getString(R.string.inf_edit)).performClick()
        val input = compose.onNode(hasSetTextAction())
        val review = compose.onNodeWithText(activity.getString(R.string.ops_review))
        review.assertIsNotEnabled()
        input.performTextReplacement("3651")
        review.assertIsNotEnabled()
        input.performTextReplacement("30")
        review.performClick()
        compose.onNodeWithText(activity.getString(R.string.inf_warning)).assertExists()
        compose.runOnIdle { Assert.assertNull(result) }
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.Retention(policy,30),result) }
    }

    @Test fun traceLinkRequiresApiReadAndUsesOnlyTheVisibleTrace() {
        var access by mutableStateOf(AdminAccess(true,setOf("system.read")))
        val request = Diagnostic.Request(503,3112.0,"","a".repeat(32),true)
        var selected = ""
        activity.setContent { NativeTheme { MorphePanel {
            DiagnosticCard(AdminRow("GET /api/test",""),request,access,false) { selected = it }
        } } }
        val button = activity.getString(R.string.obs_correlate)
        compose.onNodeWithText(button).assertDoesNotExist()
        compose.runOnIdle { access = AdminAccess(true,setOf("system.read","api.read")) }
        compose.onNodeWithText(button).performClick()
        compose.runOnIdle { Assert.assertEquals(request.trace,selected) }
    }

    @Test fun connectionConfirmationClosesOnCancelAndDoesNotSurvivePermissionLoss() {
        val client = AdminConnection.Client("Example","mcpc_"+"a".repeat(43),"report",true,true,false,"",false,1,4,19,"","")
        var access by mutableStateOf(AdminAccess(true,setOf("mcp.write")))
        var sent: AdminDrill? = null
        activity.setContent { NativeTheme { MorphePanel { ChannelCard(client,access,false) { sent = it } } } }
        val pause = activity.getString(R.string.channel_pause)
        compose.onNodeWithText(pause).performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_cancel)).performClick()
        compose.runOnIdle { Assert.assertNull(sent) }
        compose.onNodeWithText(pause).performClick()
        compose.runOnIdle { access = AdminAccess(true,setOf("mcp.read")) }
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).assertDoesNotExist()
        compose.onNodeWithText(pause).assertDoesNotExist()
        compose.runOnIdle { access = AdminAccess(true,setOf("mcp.write")) }
        compose.onNodeWithText(pause).performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.Connection(client,ChannelAction.PAUSE),sent) }
    }

    @Test fun singleProviderCheckNeedsExplicitConfirmation() {
        val info = ReleaseEntry.Provider("telegram_otp","stale",true,false,"",null,"")
        val row = AdminRow("Telegram OTP","",release=info)
        var sent: AdminDrill? = null
        activity.setContent { NativeTheme { MorphePanel {
            ReleaseRow(row,AdminAccess(true,setOf("system.write")),false,"a".repeat(40)) { sent = it }
        } } }
        val run = activity.getString(R.string.rel_check)
        compose.onNodeWithText(run).performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_cancel)).performClick()
        compose.runOnIdle { Assert.assertNull(sent) }
        compose.onNodeWithText(run).performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_confirm)).performClick()
        compose.runOnIdle { Assert.assertEquals(AdminDrill.CheckProvider(info),sent) }
    }

    @Test fun trafficPeriodAndBreakdownsSwitchWithoutExposingVisitRecords() {
        var picked = DeskFilter()
        val report = TrafficReport(2,3,listOf(TrafficDay("2027-01-02",0,0)),
            listOf(TrafficGroup("mobile",4)),listOf(TrafficGroup("Chrome",4)),emptyList())
        activity.setContent { NativeTheme { Column {
            TrafficPeriod(DeskFilter(),false) { picked = it }
            TrafficPanels(report)
        } } }
        compose.onNodeWithText(activity.getString(R.string.traffic_today)).performClick()
        compose.runOnIdle { Assert.assertEquals("1", picked.state) }
        compose.onNodeWithText("2027-01-02", substring=true).assertExists()
        compose.onNodeWithText(activity.getString(R.string.traffic_browsers)).performClick()
        compose.onNodeWithText("Chrome", substring=true).assertExists()
        compose.onNodeWithText(activity.getString(R.string.traffic_systems)).performScrollTo().performClick()
        compose.onNodeWithText(activity.getString(R.string.admin_empty)).assertExists()
    }

    @Test fun personalNoticeRequiresExplicitConfirmation() {
        val user = AdminUser("a".repeat(24),"Demo","demo@example.org","user","active",true)
        var action: AdminDrill? = null
        activity.setContent { NativeTheme {
            PersonalNoticeButton(user,AdminAccess(true,setOf("users.read","notifications.write")),1,"",false) { action=it }
        } }
        compose.onNodeWithText(activity.getString(R.string.notice_compose)).performClick()
        compose.onAllNodes(hasSetTextAction())[0].performTextInput("Demo title")
        compose.onAllNodes(hasSetTextAction())[1].performTextInput("Demo body")
        compose.onNodeWithText(activity.getString(R.string.notice_preview)).performClick()
        compose.onNodeWithText("Demo body").assertExists()
        compose.runOnIdle { Assert.assertNull(action) }
        compose.onNodeWithText(activity.getString(R.string.notice_send)).performClick()
        compose.runOnIdle { Assert.assertEquals(user,(action as AdminDrill.NotifyUser).target) }
    }
}
