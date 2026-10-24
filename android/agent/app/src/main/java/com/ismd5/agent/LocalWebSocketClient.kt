package com.ismd5.agent

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.TimeUnit

/** One explicit foreground session; stale callbacks never affect a later connection. */
class LocalWebSocketClient(private val listener:(Event)->Unit) {
    data class Event(val kind:String,val text:String="",val code:Int?=null)
    companion object {
        const val MESSAGE_LIMIT=65536
        private val engine=OkHttpClient.Builder().retryOnConnectionFailure(false)
            .followRedirects(false).followSslRedirects(false)
            .connectTimeout(10,TimeUnit.SECONDS).readTimeout(0,TimeUnit.SECONDS)
            .pingInterval(30,TimeUnit.SECONDS).build()
        fun request(url:String,headers:JSONObject,variables:JSONObject):Request {
            val target=LocalApiClient.substitute(url.trim(),variables)
            val uri=URI(target)
            require(target.length<=4096 && uri.scheme?.lowercase() in setOf("ws","wss") &&
                uri.host!=null && uri.userInfo==null && uri.fragment==null) {"WS_INVALID_URL"}
            LocalApiClient.validate(JSONObject().put("url",target).put("headers",headers))
            val builder=Request.Builder().url(target)
            val reserved=setOf("host","connection","upgrade","content-length","transfer-encoding",
                "sec-websocket-key","sec-websocket-version","sec-websocket-accept","sec-websocket-extensions")
            for(key in headers.keys()) {
                require(key.lowercase() !in reserved) {"WS_RESERVED_HEADER"}
                val value=LocalApiClient.substitute(headers.getString(key),variables)
                require(value.length<=8192 && value.all {it.code in 32..126 || it=='\t'}) {"WS_INVALID_HEADER"}
                builder.header(key,value)
            }
            return builder.build()
        }
        fun decodeBinary(value:String):ByteArray {
            require(value.length<=87384) {"WS_MESSAGE_TOO_LARGE"}
            val bytes=java.util.Base64.getDecoder().decode(value)
            require(bytes.size<=MESSAGE_LIMIT) {"WS_MESSAGE_TOO_LARGE"}
            return bytes
        }
    }
    private var generation=0L
    private var socket:WebSocket?=null
    private var state="closed"
    @Synchronized fun state()=state
    @Synchronized fun connect(request:Request) {
        check(state=="closed" || state=="error") {"WS_ALREADY_CONNECTED"}
        val epoch=++generation
        state="connecting";listener(Event(state))
        socket=engine.newWebSocket(request,object:WebSocketListener() {
            private fun current(action:()->Unit)=synchronized(this@LocalWebSocketClient) {
                if(epoch==generation) action()
            }
            override fun onOpen(webSocket:WebSocket,response:Response)=current {
                state="open";listener(Event(state,code=response.code))
            }
            override fun onMessage(webSocket:WebSocket,text:String)=current {
                if(text.toByteArray().size>MESSAGE_LIMIT) {
                    disconnect();listener(Event("limit"))
                } else listener(Event("received",text))
            }
            override fun onMessage(webSocket:WebSocket,bytes:ByteString)=current {
                if(bytes.size>MESSAGE_LIMIT) {
                    disconnect();listener(Event("limit"))
                } else listener(Event("received_binary",bytes.base64()))
            }
            override fun onClosing(webSocket:WebSocket,code:Int,reason:String)=current {
                state="closing";listener(Event(state,code=code))
                webSocket.close(if(code==1005) 1000 else code,null)
            }
            override fun onClosed(webSocket:WebSocket,code:Int,reason:String)=current {
                socket=null;state="closed";listener(Event(state,code=code))
            }
            override fun onFailure(webSocket:WebSocket,t:Throwable,response:Response?)=current {
                runCatching {response?.close()}
                socket=null;state="error";listener(Event(state,code=response?.code))
            }
        })
    }
    @Synchronized fun send(text:String,binary:Boolean=false) {
        check(state=="open") {"WS_NOT_CONNECTED"}
        val bytes=if(binary) decodeBinary(text) else text.toByteArray(Charsets.UTF_8)
        require(bytes.size<=MESSAGE_LIMIT) {"WS_MESSAGE_TOO_LARGE"}
        val active=socket ?: error("WS_NOT_CONNECTED")
        check(active.queueSize()+bytes.size<=262144) {"WS_SEND_FAILED"}
        val accepted=if(binary) active.send(bytes.toByteString()) else active.send(text)
        check(accepted==true) {"WS_SEND_FAILED"}
        listener(Event(if(binary) "sent_binary" else "sent",text))
    }
    @Synchronized fun disconnect() {
        ++generation
        val active=socket
        socket=null
        val changed=state!="closed"
        state="closed"
        // Cancel also covers CONNECTING and prevents a close handshake from keeping
        // a background Activity alive. No reconnect or queued-message replay.
        active?.cancel()
        if(changed) listener(Event(state))
    }
}
