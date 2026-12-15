package com.ismd5.notifyvn

import java.util.regex.Matcher
import java.util.regex.Pattern

/** Replace fragments in TTS output without suppressing a notification. */
object SpokenWordReplacements {
    data class Rule(val id:String,val find:String,val replacement:String,val regex:Boolean)
    data class Change(val rules:List<Rule>,val error:String?=null)
    const val MAX_RULES=50
    const val MAX_FIND=160
    const val MAX_REPLACEMENT=220

    fun validate(find:String,replacement:String,regex:Boolean):String? {
        SpeechTextRules.validate(find,regex)?.let {return it}
        if(replacement.length>MAX_REPLACEMENT) return "Nội dung thay thế quá dài"
        if(find.length>MAX_FIND) return "Mẫu tìm kiếm quá dài"
        if(regex) {
            // Validate group references even if today's test text doesn't match.
            val compiled=runCatching {Pattern.compile(find)}.getOrNull()
                ?:return "Regex không hợp lệ"
            val groups=compiled.matcher("").groupCount()
            Regex("""(?<!\\)\$(\d+)""").findAll(replacement).forEach {
                val id=it.groupValues[1].toIntOrNull() ?:return "Nhóm Regex không hợp lệ"
                if(id<1 || id>groups) return "Không tồn tại nhóm \$$id"
            }
            if(replacement.endsWith("\\") || Regex("""(?<!\\)\$(?!\d)""").containsMatchIn(replacement))
                return "Ký tự \$ hoặc \\ phải được escape trong thay thế Regex"
        }
        return null
    }

    fun upsert(existing:List<Rule>,id:String?,find:String,replacement:String,
               regex:Boolean,newId:String):Change {
        val match=find.trim()
        val value=replacement.trim()
        validate(match,value,regex)?.let {return Change(existing,it)}
        val index=if(id==null)-1 else existing.indexOfFirst {it.id==id}
        if(id!=null && index<0)return Change(existing,"Quy tắc đã bị thay đổi")
        if(index<0 && existing.size>=MAX_RULES) return Change(existing,"Tối đa 50 quy tắc")
        if(existing.any {it.id!=id && it.find==match && it.regex==regex})
            return Change(existing,"Mẫu tìm kiếm này đã có")
        val next=existing.toMutableList()
        val rule=Rule(id?:newId,match,value,regex)
        if(index>=0)next[index]=rule else next.add(rule)
        return Change(next)
    }

    fun delete(existing:List<Rule>,id:String)=existing.filterNot {it.id==id}

    fun apply(text:String,rules:List<Rule>):String {
        if(rules.isEmpty())return text
        var value=text.take(1200)
        for(rule in rules.take(MAX_RULES)) {
            if(validate(rule.find,rule.replacement,rule.regex)!=null)continue
            value=try {
                val flags=Pattern.CASE_INSENSITIVE or Pattern.UNICODE_CASE
                val pattern=if(rule.regex) Pattern.compile(rule.find,flags)
                    else Pattern.compile(rule.find,flags or Pattern.LITERAL)
                val replacement=if(rule.regex)rule.replacement
                    else Matcher.quoteReplacement(rule.replacement)
                pattern.matcher(value).replaceAll(replacement)
            } catch (_:RuntimeException) {value}
        }
        return value.replace(Regex("""[ \t]{2,}""")," ").trim()
            .ifBlank {"Bạn có thông báo mới."}
    }
}
