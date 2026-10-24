package com.ismd5.notifyvn

import android.content.Context
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.text.Normalizer
import java.util.Locale

/** Renders only matching app rows; no orphan separators or empty space below search. */
object AppSearchList {
    fun normalize(value: String): String =
        Normalizer.normalize(value.lowercase(Locale.ROOT).replace('đ','d'),Normalizer.Form.NFD)
            .replace(Regex("\\p{M}+"),"")
            .trim()

    fun matches(label: String, query: String): Boolean =
        normalize(label).contains(normalize(query))

    fun bind(
        context: Context,
        search: EditText,
        holder: LinearLayout,
        scroll: ScrollView,
        rows: List<Pair<String,View>>,
        maxHeightDp: Int,
        addDivider: (LinearLayout)->Unit
    ) {
        val density=context.resources.displayMetrics.density
        fun dp(value:Int)=(value*density+0.5f).toInt()
        fun update(raw:String) {
            val filtered=rows.filter { matches(it.first,raw) }
            holder.removeAllViews()
            filtered.forEachIndexed { index,item ->
                if(index!=0) addDivider(holder)
                holder.addView(item.second)
            }
            if(filtered.isEmpty()) holder.addView(TextView(context).apply {
                text="Không tìm thấy ứng dụng"
                textSize=14f
                setPadding(dp(8),dp(18),dp(8),dp(18))
            })
            val height=dp((filtered.size.coerceAtLeast(1)*63+12).coerceAtMost(maxHeightDp))
            scroll.layoutParams=scroll.layoutParams.apply {this.height=height}
            scroll.scrollTo(0,0)
        }
        search.addTextChangedListener(object:TextWatcher {
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int) {
                update(s?.toString().orEmpty())
            }
            override fun afterTextChanged(s:Editable?){}
        })
        update(search.text?.toString().orEmpty())
    }
}
