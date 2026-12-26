package com.ismd5.core

data class Contact(val label: String, val uri: String)
data class PublicHome(val name: String, val title: String, val contacts: List<Contact>) {
    companion object {
        // Read only the published profile's text and supported contact destinations.
        // No cookies, secondary resources, tracking scripts or executable HTML.
        private val heading = Regex("""<h1 class="(?:portfolio-name|home-name)[^"]*">([^<]{1,160})</h1>""")
        private val description = Regex("""<span class="portfolio-title">([^<]{1,180})</span>""")
        private val link = Regex("""<a\s+href="([^"\s]{1,300})"\s+class="[^"]{0,200}portfolio-social-btn[^"]*"""")
        private fun plain(text: String) = text.replace("&amp;", "&").replace("&#39;", "'")
            .replace("&quot;", "\"").filterNot(Char::isISOControl).trim()
        fun from(page: String): PublicHome? {
            val name = heading.find(page)?.groupValues?.get(1)?.let(::plain)?.takeIf(String::isNotBlank) ?: return null
            val title = description.find(page)?.groupValues?.get(1)?.let(::plain).orEmpty()
            val contacts = link.findAll(page).mapNotNull {
                val uri = it.groupValues[1]
                val label = when {
                    Regex("sms:[+]?[0-9]{6,15}").matches(uri) -> "SMS"
                    Regex("mailto:[a-zA-Z0-9._+-]{1,64}@[a-zA-Z0-9.-]{1,150}").matches(uri) -> "Email"
                    Regex("https://(www[.])?(facebook[.]com|fb[.]com)/[a-zA-Z0-9_.-]{1,100}/?").matches(uri) -> "Facebook"
                    Regex("https://zalo[.]me/[a-zA-Z0-9_.-]{1,100}/?").matches(uri) -> "Zalo"
                    else -> null
                }
                label?.let { Contact(it, uri) }
            }.distinctBy { it.label }.take(4).toList()
            return PublicHome(name, title, contacts)
        }
    }
}
