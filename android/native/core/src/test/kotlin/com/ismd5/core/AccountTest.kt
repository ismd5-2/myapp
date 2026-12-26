package com.ismd5.core

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class AccountTest {
    private fun obj(input: String) = Json.parseToJsonElement(input).jsonObject

    @Test fun homeDoesNotFollowArbitraryDestinationsOrGuessFailedBalances() {
        val data = HomeSummary.from(obj("""{"wallet":{"status":"unavailable","data":{"balance":10}},
            "cart":{"status":"ok","data":{"quantity":0}},"addons":{"status":"ok","data":{"items":[
            {"name":"Bad","userEnabled":true,"href":"//host.invalid"},
            {"name":"Good","userEnabled":true,"href":"/addons/example"}]}}}"""))
        assertNull(data.balance)
        assertEquals(0L, data.quantity)
        assertEquals("/addons/example", data.addons.single().path)
        val page = PublicHome.from("""<h1 class="portfolio-name fw-bold">Demo</h1>
            <a href="https://fb.com/example" class="btn portfolio-social-btn">
            <a href="sms:1234567?body=unsafe" class="btn portfolio-social-btn">
            <a href="intent://example" class="btn portfolio-social-btn">
            <a href="https://zalo.me.evil/12345" class="btn portfolio-social-btn">
            <a href="https://fb.com@invalid/path" class="btn portfolio-social-btn">""")!!
        assertEquals("Demo", page.name)
        assertEquals("Facebook", page.contacts.single().label)
    }
    @Test fun inboxAcceptsOtherCategoriesButOnlyRealSecurityRequestsHaveReviewActions() {
        val id = "a".repeat(24)
        for (category in NOTICE_CATEGORIES) {
            val data = obj("""{"items":[{"id":"$id","category":"$category","title":"Demo","message":"Text",
                "createdAt":"date","read":false,"data":{"approvalState":"pending","approvalId":"$id"}}],"unread":1}""")
            val notice = NativeInbox.from(data, false).items.single()
            assertEquals(if (category == "security") id else null, notice.approvalId)
        }
    }
    @Test fun optionalChannelPatchDoesNotOverrideSecurityOrStaleChannels() {
        val channels = NotificationChannels(true, false, true)
        val current = NotificationPrefs(listOf("system", "messages", "account", "addons").associateWith { channels })
        val next = NotificationPrefs(current.channels + ("messages" to channels.copy(email = true)))
        assertEquals(obj("""{"preferences":{"messages":{"email":true}}}"""), current.patch(next))
    }
    @Test fun ticketNotesAreNotUserMessagesAndStaffViewsRequireTheirOwnGrant() {
        val id = "a".repeat(24)
        val thread = obj("""{"id":"$id","subject":"Example","status":"new","messages":[{"kind":"note","text":"internal","at":"now"}]}""")
        assertThrows(ProtocolFailure::class.java) { SupportThread.from(thread, id, false) }
        assertEquals("note", SupportThread.from(thread, id, true).messages.single().kind)
        assertFalse(AdminSection.SUPPORT.permitted(AdminAccess(true, setOf("users.read"))))
        assertTrue(AdminSection.SUPPORT.permitted(AdminAccess(true, setOf("support.write"))))
    }
}
