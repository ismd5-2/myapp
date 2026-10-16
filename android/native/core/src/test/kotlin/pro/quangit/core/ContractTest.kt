package pro.quangit.core

import org.junit.Assert.*
import org.junit.Test

class ContractTest {
    private fun success(data: String) = """{"status":true,"code":200,"message":"OK","data":$data}"""
    private fun rejects(block: () -> Unit) {
        try { block(); fail("Expected protocol failure") } catch (_: ProtocolFailure) {}
    }
    @Test fun challengeDoesNotAuthenticateEvenIfPayloadContainsUser() {
        val step = AuthContract.loginStep(success("""{"requiresTwoFactor":true,"challenge":"secret-fixture","user":{"_id":"admin"}}"""))
        assertTrue(step is LoginStep.Pending)
        assertFalse(step.toString().contains("secret-fixture"))
    }
    @Test fun approvalCanRemainPendingWithoutReplacingExistingChallenge() {
        val step = AuthContract.loginStep(success("""{"requiresLoginApproval":true,"challenge":"approval-fixture"}""")) as LoginStep.Pending
        val next = AuthContract.loginStep(success("""{"requiresLoginApproval":true}"""), step.challenge) as LoginStep.Pending
        assertEquals("approval-fixture", next.challenge.value)
        rejects { AuthContract.loginStep(success("""{"requiresLoginApproval":true}""")) }
    }
    @Test fun successfulPayloadStillRequiresServerSessionCheck() {
        assertEquals(LoginStep.VerifySession, AuthContract.loginStep(success("""{"user":{"_id":"user","role":"admin"},"redirect":"https://evil.invalid"}""")))
    }
    @Test fun rejectsContradictoryAndMalformedChallenges() {
        for (data in listOf(
            """{"requiresTwoFactor":true,"requiresLoginApproval":true,"challenge":"x"}""",
            """{"requiresTwoFactor":"true","challenge":"x"}""",
            """{"requiresTwoFactor":true,"challenge":""}""",
            """{"requiresTwoFactor":true}""",
            """{"user":{}}"""
        )) rejects { AuthContract.loginStep(success(data)) }
    }
    @Test fun envelopeRejectsWrongStatusCodeShapeAndType() {
        for (data in listOf(
            """{"status":true,"code":401,"message":"x","data":{}}""",
            """{"status":"true","code":200,"message":"x","data":{}}""",
            """{"status":true,"code":"200","message":"x","data":{}}""",
            """{"status":true,"code":200,"message":"x","data":[]}""", "<html>login</html>"
        )) rejects { envelope(200, data) }
    }
    @Test fun displayGrantsFollowServerWriteImpliesReadAndNeverGrantByRole() {
        val access = AdminAccess(true, setOf("users.write"))
        assertTrue(access.can("users.read"))
        assertFalse(access.can("settings.read"))
        assertFalse(AdminAccess(false, setOf("*")).can("users.read"))
        assertTrue(AdminAccess(true, setOf("*")).can("users.read"))
    }
}
