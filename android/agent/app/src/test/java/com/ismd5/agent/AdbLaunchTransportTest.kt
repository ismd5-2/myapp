package com.ismd5.agent

import io.github.muntashirakon.adb.AdbConnection
import io.github.muntashirakon.adb.AdbStream
import java.io.Closeable
import java.io.DataInputStream
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** Actual libadb framing/streams against a loopback protocol peer, not physical adbd/TLS. */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34])
class AdbLaunchTransportTest {
    private val token="12345678-1234-1234-1234-123456789abc"
    private val apk="/data/app/com.ismd5.agent/base.apk"

    @Test fun normalRemoteEofReproducesPreviousReadBytesLaunchFailure() {
        Peer().use {peer->peer.connection().use {connection->
            val stream=connection.open("shell:true")
            peer.endShell()
            await {stream.isClosed}
            // Kotlin readBytes calls available() first: libadb throws on normal CLSE.
            assertThrows(IOException::class.java) {stream.openInputStream().readBytes()}
            assertTrue(connection.isConnected)
        }}
    }

    @Test fun interactiveLaunchSendsOnceAndKeepsShellUntilVerifiedReady() {
        Peer().use {peer->peer.connection().use {connection->
            var stream:AdbStream?=null
            var ready=false
            try {
                AdbStartup.start({12345},{},{
                    stream=AdbLaunch.open({connection.open(it)},apk,token)
                    assertFalse(ready)
                    assertFalse(stream!!.isClosed)
                },{ready},{true}, {
                    await {peer.commands.isNotEmpty()}
                    assertFalse(stream!!.isClosed)
                    ready=true // Binder verification is tested separately by EmbeddedControlHandoffTest.
                })
                assertTrue(ready)
                assertEquals(listOf("shell:"),peer.destinations.toList())
                assertEquals(listOf(AdbLaunch.command(apk,token)+"\n"),peer.commands.toList())
            } finally {stream?.close()}
            await {peer.closed}
        }}
    }

    @Test fun rejectedShellIsFailureAndIsNeverRetriedAsAnotherLaunch() {
        Peer(reject=true).use {peer->peer.connection().use {connection->
            assertThrows(IOException::class.java) {
                AdbStartup.start({12345},{},{
                    AdbLaunch.open({connection.open(it)},apk,token).close()
                },{false},{true},{})
            }
            assertEquals(listOf("shell:"),peer.destinations.toList())
            assertTrue(peer.commands.isEmpty())
        }}
    }

    @Test fun commandWriteWithoutBinderAcknowledgementCannotReportSuccess() {
        Peer().use {peer->peer.connection().use {connection->
            var stream:AdbStream?=null
            try {
                assertThrows(IllegalStateException::class.java) {
                    AdbStartup.start({12345},{},{
                        stream=AdbLaunch.open({connection.open(it)},apk,token)
                    },{false},{true},{})
                }
                await {peer.commands.isNotEmpty()}
                assertEquals(1,peer.destinations.size)
                assertEquals(1,peer.commands.size)
            } finally {stream?.close()}
            await {peer.closed}
        }}
    }

    @Test fun fastAcknowledgementsDoNotLoseOpenWakeups() {
        Peer().use {peer->peer.connection().use {connection->
            repeat(25) {index->
                peer.closed=false
                AdbLaunch.open({connection.open(it)},apk,token).use {
                    await {peer.commands.size==index+1}
                }
                await {peer.closed}
            }
            assertEquals(25,peer.destinations.size)
            assertEquals(25,peer.commands.size)
        }}
    }

    @Test fun spuriousWakeupCannotCompleteOpenBeforeAcknowledgement() {
        Peer(acknowledgeOpen=false).use {peer->peer.connection().use {connection->
            val worker=Executors.newSingleThreadExecutor()
            try {
                val result=worker.submit<AdbStream> {connection.open("shell:")}
                await {peer.destinations.isNotEmpty()}
                val field=AdbConnection::class.java.getDeclaredField("mOpenedStreams").apply {isAccessible=true}
                val streams=field.get(connection) as Map<*,*>
                val pending=streams.values.single() as AdbStream
                synchronized(pending) {(pending as java.lang.Object).notifyAll()}
                Thread.sleep(100)
                assertFalse("A wakeup without OKAY is not a successful OPEN",result.isDone)
                peer.acknowledge()
                result.get(5,TimeUnit.SECONDS).close()
            } finally {worker.shutdownNow()}
        }}
    }

    @Test fun unacknowledgedOpenTimesOutWithoutDispatchingCommand() {
        Peer(acknowledgeOpen=false).use {peer->peer.connection().use {connection->
            val started=System.nanoTime()
            assertThrows(java.net.SocketTimeoutException::class.java) {
                AdbLaunch.open({connection.open(it)},apk,token)
            }
            assertTrue(TimeUnit.NANOSECONDS.toSeconds(System.nanoTime()-started)<15)
            assertEquals(1,peer.destinations.size)
            assertTrue(peer.commands.isEmpty())
        }}
    }

    @Test fun cancellationWhileOpeningCannotDispatchAfterLateAcknowledgement() {
        Peer(acknowledgeOpen=false).use {peer->peer.connection().use {connection->
            val worker=Executors.newSingleThreadExecutor()
            val active=java.util.concurrent.atomic.AtomicBoolean(true)
            try {
                val result=worker.submit<AdbStream> {
                    AdbLaunch.open({connection.open(it)},apk,token,valid={active.get()})
                }
                await {peer.destinations.isNotEmpty()}
                active.set(false)
                peer.acknowledge()
                val error=assertThrows(java.util.concurrent.ExecutionException::class.java) {
                    result.get(5,TimeUnit.SECONDS)
                }
                assertEquals("ADB_START_CANCELLED",error.cause!!.message)
                assertTrue(peer.commands.isEmpty())
                await {peer.closed}
            } finally {worker.shutdownNow()}
        }}
    }

    private fun await(condition:()->Boolean) {
        val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5)
        while(!condition()) {
            check(System.nanoTime()<deadline) {"Protocol fixture timed out"}
            Thread.sleep(5)
        }
    }

    private class Peer(private val reject:Boolean=false, private val acknowledgeOpen:Boolean=true):Closeable {
        private val listener=ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))
        private val worker=Executors.newSingleThreadExecutor()
        @Volatile private var socket:Socket?=null
        @Volatile private var local=0
        @Volatile var closed=false
        val destinations=CopyOnWriteArrayList<String>()
        val commands=CopyOnWriteArrayList<String>()
        private val task=worker.submit {
            listener.accept().use {s->
                socket=s;s.soTimeout=15000
                val input=DataInputStream(s.getInputStream())
                try {
                    while(true) {
                        val header=ByteArray(24);input.readFully(header)
                        val h=ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
                        val command=h.int;val arg0=h.int;h.int;val length=h.int
                        check(length in 0..65536)
                        val payload=ByteArray(length);input.readFully(payload)
                        when(command) {
                            code("CNXN")->send("CNXN",0x01000001,4096,"device::\u0000".toByteArray())
                            code("OPEN")->{
                                local=arg0
                                destinations.add(String(payload,Charsets.UTF_8).trimEnd('\u0000'))
                                if(reject) send("CLSE",0,local)
                                else if(acknowledgeOpen) {
                                    send("OKAY",1,local)
                                    if(destinations.last()=="shell:") send("WRTE",1,local,"phone:/ $ ".toByteArray())
                                }
                            }
                            code("WRTE")->{
                                commands.add(String(payload,Charsets.UTF_8))
                                send("OKAY",1,local)
                            }
                            code("CLSE")->{closed=true;send("CLSE",1,local)}
                        }
                    }
                } catch(error:java.io.EOFException) {
                    // The tested connection owns and closes its socket.
                } catch(error:java.net.SocketException) {
                    // Closing a tested connection may reset the peer while it sends CLSE.
                    // Tests independently require the expected OPEN/command/acknowledgement.
                }
            }
        }

        fun connection():AdbConnection {
            val identity=AdbIdentity.generate()
            return AdbConnection.create("127.0.0.1",listener.localPort,identity.privateKey,identity.certificate,34)
                .also {check(it.connect(5,TimeUnit.SECONDS,false))}
        }
        fun acknowledge()=send("OKAY",1,local)
        fun endShell()=send("CLSE",1,local)
        @Synchronized private fun send(command:String,arg0:Int,arg1:Int,payload:ByteArray=byteArrayOf()) {
            val number=code(command)
            val packet=ByteBuffer.allocate(24+payload.size).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(number).putInt(arg0).putInt(arg1).putInt(payload.size)
                .putInt(payload.sumOf {it.toInt() and 255}).putInt(number.inv()).put(payload).array()
            socket!!.getOutputStream().apply {write(packet);flush()}
        }
        private fun code(text:String)=ByteBuffer.wrap(text.toByteArray(Charsets.US_ASCII)).order(ByteOrder.LITTLE_ENDIAN).int
        override fun close() {
            socket?.close();listener.close()
            try {task.get(10,TimeUnit.SECONDS)} finally {worker.shutdownNow()}
        }
    }
}
