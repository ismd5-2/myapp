package com.ismd5.core

import org.junit.Assert.*
import org.junit.Test

class AccountLinkTest {
    @Test fun exactResetAndVerifyPathsRequireExplicitConsumption() {
        for (path in listOf("/reset-password", "/auth/reset-password", "/verify-email", "/auth/verify-email")) {
            val link = AccountLink.parse("https://links.example.org$path?token=fixture_token-123&admin=1", "links.example.org")
            assertNotNull(path, link)
            assertEquals("fixture_token-123", link!!.token)
            assertFalse(link.toString().contains(link.token))
        }
    }
    @Test fun hostileAmbiguousAndUnboundedLinksAreRejected() {
        for (raw in listOf(
            "http://links.example.org/reset-password?token=abc",
            "https://links.example.org.evil.invalid/reset-password?token=abc",
            "https://user@links.example.org/reset-password?token=abc",
            "https://links.example.org:8443/reset-password?token=abc",
            "https://links.example.org/reset-password?token=abc&token=def",
            "https://links.example.org/reset-password?%74oken=abc",
            "https://links.example.org/reset-password?token=abc#fragment",
            "https://links.example.org/reset-password?token=%61bc",
            "https://links.example.org/reset-password?token=abc&redirect=https://evil.invalid",
            "https://links.example.org/reset-password/extra?token=abc",
            "https://links.example.org/reset-password?token=" + "x".repeat(201),
            "https://links.example.org/verify-email?token=abc&admin=0",
            "intent://links.example.org/reset-password?token=abc"
        )) assertNull(raw, AccountLink.parse(raw, "links.example.org"))
    }
}
