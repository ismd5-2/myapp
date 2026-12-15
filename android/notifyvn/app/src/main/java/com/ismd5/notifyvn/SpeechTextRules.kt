package com.ismd5.notifyvn

import java.util.regex.Pattern
import java.util.regex.PatternSyntaxException

/** Remove only matching spoken fragments; never discard the notification itself. */
object SpeechTextRules {
    data class Rule(val id:String,val expression:String,val regex:Boolean)
    data class Change(val rules:List<Rule>,val error:String?=null)
    const val MAX_RULES=50
    const val MAX_PATTERN=160

    fun validate(expression:String,regex:Boolean):String? {
        if(expression.isBlank()) return "Vui lòng nhập đoạn cần bỏ qua"
        if(expression.length>MAX_PATTERN) return "Tối đa $MAX_PATTERN ký tự cho mỗi quy tắc"
        if(!regex) return null
        // Java's backtracking Regex runs on a notification thread. Deny high-risk
        // constructs rather than permitting unbounded nested repetition.
        if(expression.contains("(?") || Regex("""\\[1-9]""").containsMatchIn(expression))
            return "Không hỗ trợ lookaround, nhóm đặc biệt hoặc backreference"
        if(Regex("""\)[*+?{]""").containsMatchIn(expression))
            return "Không hỗ trợ lặp nhóm Regex vì có thể gây treo máy"
        if(Regex("""\.\*.*\.\*|\.\+.*\.\+""").containsMatchIn(expression))
            return "Tránh dùng nhiều nhóm .* hoặc .+ trong cùng quy tắc"
        return try {
            val compiled=Pattern.compile(expression,
                Pattern.CASE_INSENSITIVE or Pattern.UNICODE_CASE)
            if(compiled.matcher("").find() || compiled.matcher("a").let {
                it.find() && it.start()==it.end()
            })
                "Regex không được khớp chuỗi rỗng"
            else null
        } catch (_:PatternSyntaxException) {
            "Regex không hợp lệ, hãy kiểm tra dấu ngoặc và ký tự escape"
        }
    }

    fun upsert(existing:List<Rule>,previousId:String?,expression:String,regex:Boolean,
               newId:String):Change {
        val text=expression.trim()
        validate(text,regex)?.let {return Change(existing,it)}
        val index=if(previousId==null) -1 else existing.indexOfFirst {it.id==previousId}
        if(previousId!=null && index<0) return Change(existing,"Quy tắc không còn tồn tại")
        if(index<0 && existing.size>=MAX_RULES)
            return Change(existing,"Tối đa $MAX_RULES quy tắc")
        if(existing.any {it.id!=previousId && it.expression==text && it.regex==regex})
            return Change(existing,"Quy tắc này đã có")
        val next=existing.toMutableList()
        val rule=Rule(previousId?:newId,text,regex)
        if(index>=0)next[index]=rule else next.add(rule)
        return Change(next)
    }

    fun delete(existing:List<Rule>,id:String)=existing.filterNot {it.id==id}

    fun apply(text:String,rules:List<Rule>):String {
        if(rules.isEmpty()) return text
        var value=text.take(1200)
        for(rule in rules.take(MAX_RULES)) {
            if(validate(rule.expression,rule.regex)!=null)continue
            value=try {
                val flags=Pattern.CASE_INSENSITIVE or Pattern.UNICODE_CASE
                val pattern=if(rule.regex) Pattern.compile(rule.expression,flags)
                    else Pattern.compile(rule.expression,flags or Pattern.LITERAL)
                pattern.matcher(value).replaceAll("")
            } catch (_:Exception) {value}
        }
        val result=value.replace(Regex("""[ \t]{2,}""")," ")
            .trim()
        // Even if all spoken text was removed, announce a generic notification.
        return result.ifBlank {"Bạn có thông báo mới."}
    }
}
