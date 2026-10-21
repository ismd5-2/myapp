package com.ismd5.agent

import org.junit.Assert.*
import org.junit.Test

class AdbStartupTest {
    @Test fun existingBridgeNeedsNeitherPairingNorDiscovery() {
        AdbStartup.start({error("No discovery")},{error("No connection")},{error("No launch")},
            {true},{true},{error("No wait")})
    }
    @Test fun firstConnectRetriesTransientDiscoveryAndUsesFreshConnectPort() {
        var discovers=0;var connects=0;var launches=0;var ready=false
        AdbStartup.start(
            discover={if(++discovers==1) error("ADB_DISCOVERY_FAILED") else 37000+discovers},
            connect={port->assertTrue(port in 37002..37003);if(++connects==1) throw java.net.ConnectException()},
            launch={launches++;ready=true},ready={ready},valid={true},pause={})
        assertEquals(3,discovers);assertEquals(2,connects);assertEquals(1,launches)
    }
    @Test fun laterStartReusesConnectionPathWithoutPairingAndAlreadyReadyIsIdempotent() {
        var launches=0;var ready=false
        val start={AdbStartup.start({37123},{assertEquals(37123,it)},{launches++;ready=true},{ready},{true},{})}
        start();start()
        assertEquals(1,launches)
        ready=false
        start()
        assertEquals(2,launches)
    }
    @Test fun cancelledStartCannotLaunchAfterConnection() {
        var active=true
        assertThrows(IllegalStateException::class.java) {
            AdbStartup.start({37123},{active=false},{fail("Late launch")},{false},{active},{})
        }
    }
    @Test fun uncertainShellLaunchAndAttachmentTimeoutAreNeverReplayed() {
        var launches=0
        assertThrows(java.io.IOException::class.java) {
            AdbStartup.start({37123},{},{launches++;throw java.io.IOException()},{false},{true},{})
        }
        assertEquals(1,launches)
        launches=0
        assertThrows(IllegalStateException::class.java) {
            AdbStartup.start({37123},{},{launches++},{false},{true},{})
        }
        assertEquals(1,launches)
    }
    @Test fun slowFirstAttachmentWaitsLongerWithoutAnotherLaunch() {
        var elapsed=0L;var launches=0
        val stages=mutableListOf<AdbStartFailure.Stage>()
        AdbStartup.start({37123},{},{launches++},{elapsed>=9000},{true},{elapsed+=it},{stages.add(it)})
        assertEquals(1,launches);assertTrue(elapsed>=9000)
        assertEquals(listOf(AdbStartFailure.Stage.DISCOVERY,AdbStartFailure.Stage.CONNECT,
            AdbStartFailure.Stage.LAUNCH,AdbStartFailure.Stage.ATTACH),stages)
    }
    @Test fun detachedLaunchHasFixedArgumentsAndRejectsInjectedPathsAndTokens() {
        val token="12345678-1234-1234-1234-123456789abc"
        val command=AdbLaunch.command("/data/app/base.apk",token)
        assertTrue(command.contains("/system/bin/nohup /system/bin/setsid /system/bin/app_process"))
        assertTrue(command.endsWith(">/dev/null 2>&1 </dev/null &"))
        assertThrows(IllegalArgumentException::class.java) {AdbLaunch.command("/data/app/bad'path.apk",token)}
        assertThrows(IllegalArgumentException::class.java) {AdbLaunch.command("/data/app/base.apk","bad; command")}
        assertEquals(AdbStartFailure.ATTACH,AdbStartFailure.from(IllegalStateException("private raw message"),AdbStartFailure.Stage.ATTACH))
        assertEquals(AdbStartFailure.CANCELLED,AdbStartFailure.from(IllegalStateException("ADB_START_CANCELLED"),AdbStartFailure.Stage.CONNECT))
        assertEquals(AdbStartFailure.TLS,AdbStartFailure.from(javax.net.ssl.SSLException("private"),AdbStartFailure.Stage.CONNECT))
    }
    private class AdbAuthenticationFailedException:java.io.IOException()
    @Test fun initialAuthenticationRaceRetriesSavedIdentityBeforeOneLaunch() {
        var attempts=0;var launches=0;var ready=false
        AdbStartup.start({37123},{if(++attempts<3)throw AdbAuthenticationFailedException()},
            {launches++;ready=true},{ready},{true},{})
        assertEquals(3,attempts);assertEquals(1,launches)
    }
    @Test fun revokedAuthorizationRemainsBoundedAndNeverLaunches() {
        var attempts=0;var launches=0
        val failure=assertThrows(AdbAuthenticationFailedException::class.java) {
            AdbStartup.start({37123},{attempts++;throw AdbAuthenticationFailedException()},
                {launches++},{false},{true},{})
        }
        assertEquals(3,attempts);assertEquals(0,launches)
        assertEquals(AdbStartFailure.PAIR_REQUIRED,AdbStartFailure.from(failure,AdbStartFailure.Stage.CONNECT))
    }
    @Test fun permanentlyUnavailableConnectionIsBounded() {
        var attempts=0
        assertThrows(java.net.ConnectException::class.java) {
            AdbStartup.start({37123},{attempts++;throw java.net.ConnectException()},{fail("Launch")},{false},{true},{})
        }
        assertEquals(3,attempts)
    }
}
