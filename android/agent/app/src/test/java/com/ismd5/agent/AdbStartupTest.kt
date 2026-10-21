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
    @Test fun permanentlyUnavailableConnectionIsBounded() {
        var attempts=0
        assertThrows(java.net.ConnectException::class.java) {
            AdbStartup.start({37123},{attempts++;throw java.net.ConnectException()},{fail("Launch")},{false},{true},{})
        }
        assertEquals(3,attempts)
    }
}
