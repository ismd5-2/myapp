package com.ismd5.agent

import android.os.SystemClock
import android.util.Xml
import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import java.io.StringReader
import java.util.UUID

private val BOUNDS = Regex("\\[(\\d+),(\\d+)]\\[(\\d+),(\\d+)]")

data class UiElement(
    val id: String,
    val parentId: String?,
    val className: String,
    val resourceId: String,
    val text: String,
    val description: String,
    val packageName: String,
    val x1: Int,
    val y1: Int,
    val x2: Int,
    val y2: Int,
    val clickable: Boolean,
    val enabled: Boolean,
    val scrollable: Boolean,
    val focused: Boolean,
    val password: Boolean,
    val depth: Int
) {
    fun json() = JSONObject()
        .put("id", id).put("parentId", parentId ?: JSONObject.NULL)
        .put("class", className).put("resourceId", resourceId)
        .put("text", if (password) "[REDACTED]" else text)
        .put("contentDescription", description).put("package", packageName)
        .put("bounds", JSONArray(listOf(x1, y1, x2, y2)))
        .put("center", JSONArray(listOf((x1+x2)/2, (y1+y2)/2)))
        .put("clickable", clickable).put("enabled", enabled)
        .put("scrollable", scrollable).put("focused", focused)
        .put("password", password).put("depth", depth)
}

data class UiSnapshot(
    val id: String = UUID.randomUUID().toString(),
    val timestampMs: Long = System.currentTimeMillis(),
    val capturedAtElapsedMs: Long = SystemClock.elapsedRealtime(),
    val elements: List<UiElement>
) {
    fun json() = JSONObject().put("snapshotId", id).put("timestampMs", timestampMs)
        .put("count", elements.size)
        .put("elements", JSONArray().also { arr -> elements.forEach { arr.put(it.json()) } })

    fun revalidatedPosition(previous:UiElement,allowLabelChange:Boolean):Pair<Int,Int> {
        val found=elements.filter {
            it.packageName==previous.packageName && it.className==previous.className && it.resourceId==previous.resourceId &&
            (allowLabelChange || (it.text==previous.text && it.description==previous.description)) &&
            it.x1==previous.x1 && it.y1==previous.y1 && it.x2==previous.x2 && it.y2==previous.y2
        }
        check(found.size==1) {"UI_CHANGED"}
        return tapPosition(found.single().id)
    }

    fun tapPosition(elementId: String): Pair<Int, Int> {
        check(SystemClock.elapsedRealtime() - capturedAtElapsedMs < 5_000L) {
            "SNAPSHOT_EXPIRED"
        }
        val selected = elements.firstOrNull { it.id == elementId }
            ?: error("ELEMENT_MISSING")
        check(selected.enabled) { "ELEMENT_UNAVAILABLE" }
        val byId = elements.associateBy { it.id }
        var candidate = selected
        while (!candidate.clickable) {
            val parent = candidate.parentId ?: break
            candidate = byId[parent] ?: break
        }
        check(candidate.clickable && candidate.enabled) { "ELEMENT_NOT_CLICKABLE" }
        check(candidate.x2 > candidate.x1 && candidate.y2 > candidate.y1) { "ELEMENT_INVISIBLE" }
        return ((candidate.x1 + candidate.x2) / 2) to ((candidate.y1 + candidate.y2) / 2)
    }
}

object UiParser {
    fun parse(xml: String): UiSnapshot {
        val parser = Xml.newPullParser()
        parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
        parser.setInput(StringReader(xml))
        val elements = ArrayList<UiElement>()
        val ancestors = ArrayList<String>()
        while (parser.eventType != XmlPullParser.END_DOCUMENT) {
            when (parser.eventType) {
                XmlPullParser.START_TAG -> if (parser.name == "node") {
                    check(elements.size < 2500) { "UI tree contains too many elements" }
                    fun att(key: String) = parser.getAttributeValue(null, key) ?: ""
                    val coords = BOUNDS.matchEntire(att("bounds"))?.groupValues
                    val x1 = coords?.get(1)?.toIntOrNull() ?: 0
                    val y1 = coords?.get(2)?.toIntOrNull() ?: 0
                    val x2 = coords?.get(3)?.toIntOrNull() ?: 0
                    val y2 = coords?.get(4)?.toIntOrNull() ?: 0
                    val node = UiElement(
                        id = "e${elements.size + 1}",
                        parentId = ancestors.lastOrNull(),
                        className = att("class"), resourceId = att("resource-id"),
                        text = att("text"), description = if (att("password") == "true") "" else att("content-desc"),
                        packageName = att("package"), x1 = x1, y1 = y1, x2 = x2, y2 = y2,
                        clickable = att("clickable") == "true", enabled = att("enabled") == "true",
                        scrollable = att("scrollable") == "true", focused = att("focused") == "true",
                        password = att("password") == "true", depth = ancestors.size
                    )
                    elements.add(node)
                    ancestors.add(node.id)
                }
                XmlPullParser.END_TAG -> if (parser.name == "node" && ancestors.isNotEmpty()) {
                    ancestors.removeAt(ancestors.lastIndex)
                }
            }
            parser.next()
        }
        return UiSnapshot(elements = elements)
    }
}
