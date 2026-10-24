package com.ismd5.notifyvn

/** Operations on the existing line-separated keyword store, preserving order and casing. */
object KeywordListEditor {
    data class Result(val keywords:List<String>,val error:String?=null)
    private fun identity(text:String):String =
        java.text.Normalizer.normalize(
            text.replace('đ','d').replace('Đ','D'),java.text.Normalizer.Form.NFD)
            .replace(Regex("\\p{M}+"),"")
            .lowercase(java.util.Locale.ROOT).trim().replace(Regex("\\s+")," ")

    fun change(existing:List<String>,previous:String?,raw:String):Result {
        val keyword=raw.trim()
        if(keyword.isBlank()) return Result(existing,"Vui lòng nhập từ khóa")
        if(keyword.length>180) return Result(existing,"Từ khóa tối đa 180 ký tự")
        if(keyword.any { it=='\n' || it=='\r' || it==',' || it==';' })
            return Result(existing,"Mỗi mục chỉ chứa một từ khóa, không dùng dấu phẩy hoặc xuống dòng")
        val index=if(previous==null) -1 else existing.indexOfFirst {
            identity(it)==identity(previous)
        }
        if(previous!=null && index<0) return Result(existing,"Từ khóa đã thay đổi, hãy mở lại")
        if(existing.anyIndexed { i,s -> i!=index && identity(s)==identity(keyword) })
            return Result(existing,"Từ khóa này đã có trong danh sách")
        if(index==-1 && existing.size>=100)
            return Result(existing,"Tối đa 100 từ khóa")
        val next=existing.toMutableList()
        if(index>=0) next[index]=keyword else next.add(keyword)
        return Result(next)
    }

    fun delete(existing:List<String>,keyword:String):List<String> =
        existing.filterNot {identity(it)==identity(keyword)}

    private inline fun <T> Iterable<T>.anyIndexed(predicate:(Int,T)->Boolean):Boolean {
        for((i,item) in withIndex()) if(predicate(i,item))return true
        return false
    }
}
