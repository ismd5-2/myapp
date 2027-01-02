package com.ismd5.core

import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class AdminExpansionTest {
    @Test fun sectionsUseFixedHttpsApiPathsAndGatedAccess() {
        val all = AdminAccess(true, setOf("*"))
        assertEquals(81, AdminSection.entries.size)
        assertTrue(AdminSection.entries.all { it.path.startsWith("/api/admin/") || it.path == "/api/admin" })
        assertTrue(AdminSection.entries.all { it.path.matches(Regex("/api/admin(?:/[a-z0-9-]+)*")) })
        assertTrue(AdminSection.entries.all { it.permitted(all) })
        assertTrue(AdminSection.entries.all { !it.permitted(AdminAccess(false, setOf("*"))) })
        assertFalse(AdminSection.DOCKER.permitted(AdminAccess(true, setOf("docker.read"))))
        assertFalse(AdminSection.DOCKER.permitted(AdminAccess(true, setOf("system.read"))))
        assertTrue(AdminSection.DOCKER.permitted(AdminAccess(true, setOf("system.read", "docker.read"))))
        assertFalse(AdminSection.ZONES.permitted(AdminAccess(true,setOf("cloudflare.read"))))
        assertFalse(AdminSection.ZONES.permitted(AdminAccess(true,setOf("system.read"))))
        assertTrue(AdminSection.ZONES.permitted(AdminAccess(true,setOf("system.read","cloudflare.read"))))
        val commerce = AdminAccess(true, setOf("wallets.write", "commerce.read"))
        assertTrue(AdminSection.WALLETS.permitted(commerce))
        assertTrue(AdminSection.ORDERS.permitted(commerce))
        assertFalse(AdminSection.AFFILIATE.permitted(commerce))
        assertFalse(AdminSection.SECURITY.permitted(commerce))
    }

    @Test fun twoPageUserListHonorsBackendTotal() {
        val root = Json.parseToJsonElement("""{"items":[{"name":"A","email":"a@example.org"},{"name":"B","email":"b@example.org"}],"total":25}""")
        val first = AdminContract.parse(AdminSection.USERS, root, 1)
        val second = AdminContract.parse(AdminSection.USERS, root, 2)
        assertTrue(first.hasNext)
        assertFalse(second.hasNext)
        assertEquals("A", first.rows[0].title)
        assertEquals("25", first.metrics.single().detail)
    }

    @Test fun projectRevenueDataSafelyWithoutRenderingSecrets() {
        val root = Json.parseToJsonElement("""{"items":[{"_id":"ord1","status":"paid","total":50000,"password":"private","apiKey":"secret","url":"https://example.org","html":"<script>x</script>"}],"total":1}""")
        val result = AdminContract.parse(AdminSection.ORDERS, root)
        assertEquals("ord1", result.rows.single().title)
        assertEquals("paid · 50000", result.rows.single().detail)
        assertFalse(result.toString().contains("private"))
        assertFalse(result.toString().contains("secret"))
        assertFalse(result.toString().contains("example.org"))
        assertFalse(result.toString().contains("<script>"))
    }

    @Test fun projectConfigAllowsOnlyKnownFields() {
        val data = Json.parseToJsonElement("""{"appName":"Demo","description":"Welcome","theme":"dark","pageLoader":"skeleton","language":"vi","maintenance":true,"smtpPassword":"DO-NOT-RENDER"}""")
        val result = AdminContract.parse(AdminSection.SITE, data)
        assertEquals(setOf("appName", "theme", "language", "pageLoader", "maintenance"), result.metrics.map { it.title }.toSet())
        assertFalse(result.toString().contains("DO-NOT-RENDER"))
    }

    @Test fun permissionListShowsRoleKeysButNotFullPolicy() {
        val data = Json.parseToJsonElement("""{"roles":[{"key":"staff","name":"Staff","grants":["users.read","secrets.read"]}]}""")
        val result = AdminContract.parse(AdminSection.PERMISSIONS, data)
        assertEquals("Staff", result.rows.single().title)
        assertFalse(result.toString().contains("secrets.read"))
    }

    @Test fun invalidShapeFailsClosed() {
        for (section in listOf(AdminSection.ADDONS, AdminSection.PERMISSIONS, AdminSection.OVERVIEW)) {
            try {
                AdminContract.parse(section, Json.parseToJsonElement("null"))
                fail("Expected ProtocolFailure $section")
            } catch (_: ProtocolFailure) { }
        }
    }
}
