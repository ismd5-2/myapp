package pro.quangit.core

import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class AdminContractTest {
    @Test fun sectionsAlwaysEnforceEffectiveGrants() {
        val scoped = AdminAccess(true, setOf("users.write", "audit.read"))
        assertTrue(AdminSection.OVERVIEW.permitted(scoped))
        assertTrue(AdminSection.USERS.permitted(scoped))
        assertTrue(AdminSection.AUDIT.permitted(scoped))
        assertFalse(AdminSection.ADDONS.permitted(scoped))
        assertFalse(AdminSection.SYSTEM.permitted(scoped))
        for (section in AdminSection.entries) {
            assertFalse(section.permitted(AdminAccess(false, setOf("*"))))
        }
    }

    @Test fun dashboardHandlesNullableMetricsWithoutInventingZeros() {
        val data = Json.parseToJsonElement("""{"users":12,"admins":null,"cronJobs":0,"backups":null}""")
        val result = AdminContract.parse(AdminSection.OVERVIEW, data)
        assertEquals(listOf("users", "cronJobs"), result.metrics.map { it.title })
        assertEquals(listOf("12", "0"), result.metrics.map { it.detail })
    }

    @Test fun listDisplaysOnlyWhitelistedSafeFields() {
        val users = Json.parseToJsonElement("""{"total":1,"items":[{"name":"Demo","email":"demo@example.org","auth_token":"sensitive"}]}""")
        val result = AdminContract.parse(AdminSection.USERS, users)
        assertEquals("Demo", result.rows.single().title)
        assertFalse(result.toString().contains("sensitive"))
        assertEquals("1", result.metrics.single().detail)
    }

    @Test fun rejectsUnexpectedAddonShape() {
        try {
            AdminContract.parse(AdminSection.ADDONS, Json.parseToJsonElement("""{"items":[]}"""))
            fail("Expected failure")
        } catch (_: ProtocolFailure) {}
    }

    @Test fun arrayDataIsAllowedForAddonButNotObjectContract() {
        val body = """{"status":true,"code":200,"message":"OK","data":[{"_id":"sample","enabled":true}]}"""
        assertEquals("sample", AdminContract.parse(AdminSection.ADDONS, envelopeAny(200, body)).rows.single().title)
        try { envelope(200, body); fail("Object envelope must reject array") }
        catch (_: ProtocolFailure) {}
    }
}
