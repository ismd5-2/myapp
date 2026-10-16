package pro.quangit.core

import org.junit.Assert.*
import org.junit.Test

class AccountLinkTest {
    @Test fun exactResetAndVerifyPathsRequireExplicitConsumption() {
        for (path in listOf("/reset-password", "/auth/reset-password", "/verify-email", "/auth/verify-email")) {
            val link = AccountLink.parse("https://quangit.pro$path?token=fixture_token-123&admin=1")
            assertNotNull(path, link)
            assertEquals("fixture_token-123", link!!.token)
            assertFalse(link.toString().contains(link.token))
        }
    }
    @Test fun hostileAmbiguousAndUnboundedLinksAreRejected() {
        for (raw in listOf(
            "http://quangit.pro/reset-password?token=abc",
            "https://quangit.pro.evil.invalid/reset-password?token=abc",
            "https://user@quangit.pro/reset-password?token=abc",
            "https://quangit.pro:8443/reset-password?token=abc",
            "https://quangit.pro/reset-password?token=abc&token=def",
            "https://quangit.pro/reset-password?%74oken=abc",
            "https://quangit.pro/reset-password?token=abc#fragment",
            "https://quangit.pro/reset-password?token=%61bc",
            "https://quangit.pro/reset-password?token=abc&redirect=https://evil.invalid",
            "https://quangit.pro/reset-password/extra?token=abc",
            "https://quangit.pro/reset-password?token=" + "x".repeat(201),
            "https://quangit.pro/verify-email?token=abc&admin=0",
            "intent://quangit.pro/reset-password?token=abc"
        )) assertNull(raw, AccountLink.parse(raw))
    }
}
