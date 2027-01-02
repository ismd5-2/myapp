package com.ismd5.app

import android.content.Context
import com.ismd5.core.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID

/** Only submit commands for the current foreground screen. An expired grant or
 * reauthentication challenge always returns control to the person confirming. */
internal class MemberActions(
    private val api: NativeApi,
    private val read: () -> AuthUi,
    private val write: (AuthUi) -> Unit,
    private val active: (String) -> Boolean,
    private val foreground: () -> Boolean,
    private val operation: (suspend () -> Unit) -> Unit
) {
    private fun run(page: Portal, block: suspend (AccountUi, String) -> AccountUi) {
        val ui = read()
        val owner = (ui.session as? SessionSnapshot.Verified)?.userId ?: return
        if (!foreground() || ui.busy || ui.screen != Screen.SESSION || ui.portal != page || ui.inboxOpen) return
        operation {
            fun valid() = active(owner) && read().screen == Screen.SESSION && read().portal == page
            val next = try { block(ui.account, owner) } catch (error: HttpFailure) {
                if (valid() && error.code in setOf(400, 409) &&
                    error.key in setOf("shop.stale", "shop.unavailable", "shop.addon_unavailable",
                        "deposits.outside_limits", "deposits.disabled", "affiliate.stale", "wallet.insufficient_balance")) {
                    write(read().copy(account = AccountUi(search = ui.account.search, kind = ui.account.kind),
                        noticeId = if (error.key == "shop.stale") R.string.quote_changed else null,
                        notice = if (error.key == "shop.stale") null else error.notice))
                    return@operation
                }
                throw error
            }
            if (valid()) write(read().copy(account = next))
        }
    }

    fun search(text: String, kind: String) {
        val ui = read()
        if (ui.portal !in setOf(Portal.PRODUCTS, Portal.WALLET, Portal.SUPPORT, Portal.ORDERS) || ui.busy ||
            ui.screen != Screen.SESSION || !foreground() || ui.session !is SessionSnapshot.Verified) return
        write(ui.copy(account = AccountUi(search = text.trim(), kind = kind, unread = ui.account.unread)))
    }

    fun changeLine(cart: Cart, id: String, count: Int, product: ShopProduct? = null) {
        val page = if (product == null) Portal.CART else Portal.PRODUCTS
        run(page) { account, owner ->
            require(cart === account.cart && cart.owner == owner)
            if (product != null) require(product.id == id && account.page?.rows?.any { it.product == product } == true)
            val updated = withContext(Dispatchers.IO) { api.editCart(cart, id, count, product) }
            account.copy(cart = updated)
        }
    }

    fun filterAddons(text: String) {
        val ui = read()
        if (ui.portal == Portal.ADDONS && ui.screen == Screen.SESSION && !ui.busy && foreground() &&
            ui.session is SessionSnapshot.Verified && text.length <= 100 && text.none(Char::isISOControl))
            write(ui.copy(account = ui.account.copy(search = text)))
    }

    fun clearCart(cart: Cart) = run(Portal.CART) { account, owner ->
        require(cart === account.cart && cart.owner == owner)
        account.copy(cart = withContext(Dispatchers.IO) { api.clearCart(cart) })
    }

    fun buy(cart: Cart) = run(Portal.CART) { account, owner ->
        require(cart === account.cart && owner == cart.owner && cart.available && account.verification == null &&
            (account.balance ?: -1) >= cart.total)
        val order = withContext(Dispatchers.IO) { api.checkout(cart) }
        AccountUi(order = order, unread = account.unread)
    }

    fun order(id: String) {
        val page = read().portal
        if (page !in setOf(Portal.ORDERS, Portal.ACCESS)) return
        run(page) { account, _ ->
            require(account.page?.rows?.any { it.orderId == id } == true)
            account.copy(order = withContext(Dispatchers.IO) { api.order(id) })
        }
    }

    fun closeDetails() {
        val ui = read()
        if (ui.busy || ui.screen != Screen.SESSION) return
        val page = if (ui.portal == Portal.CART && ui.account.order != null) Portal.ORDERS else ui.portal
        write(ui.copy(portal = page, account = if (page != ui.portal) AccountUi() else
            ui.account.copy(verification = null, receipt = null, order = null, transferred = null)))
    }

    // Keep the same key on an explicit retry after an ambiguous response. Never
    // store a bank reference, message or credential in preferences or saved state.
    private var depositAttempt: Pair<Triple<String, Long, String>, String>? = null
    fun deposit(rules: DepositRules, amount: Long, note: String) = run(Portal.DEPOSITS) { account, owner ->
        require(account.rules === rules)
        val input = Triple(owner, amount, note.trim())
        val key = depositAttempt?.takeIf { it.first == input }?.second ?: UUID.randomUUID().toString()
        depositAttempt = input to key
        val result = withContext(Dispatchers.IO) { api.requestDeposit(rules, amount, note, key) }
        depositAttempt = null
        AccountUi(receipt = result, unread = account.unread)
    }
    fun transfer(item: Commission) = run(Portal.AFFILIATE) { account, _ ->
        require(account.page?.rows?.any { it.commission == item } == true && account.verification == null)
        val paid = withContext(Dispatchers.IO) { api.transfer(item) }
        AccountUi(transferred = paid, unread = account.unread)
    }
    fun authenticate(password: String, code: String, context: Context? = null) {
        val page = read().portal
        if (page !in setOf(Portal.CART, Portal.AFFILIATE)) return
        run(page) { account, owner ->
            val methods = account.verification ?: throw IllegalArgumentException()
            if (context == null) {
                require(methods.password && (!methods.otp || validCode(code, true)))
                withContext(Dispatchers.IO) { api.reauthenticate(password, code.trim()) }
            } else {
                require(methods.passkey && read().passkeyAvailable)
                val challenge = withContext(Dispatchers.IO) { api.purchasePasskeyOptions() }
                if (!active(owner)) return@run account
                val response = try { NativePasskeys.authenticate(context, challenge.optionsJson) }
                catch (_: androidx.credentials.exceptions.GetCredentialException) {
                    if (active(owner)) write(read().copy(noticeId = R.string.passkey_cancelled))
                    return@run account.copy(verification = null)
                }
                if (!active(owner)) return@run account
                withContext(Dispatchers.IO) { api.verifyPurchase(challenge, response) }
            }
            if (active(owner)) write(read().copy(noticeId = R.string.confirm_again))
            AccountUi(unread = account.unread)
        }
    }
    fun openTool(id: String) {
        val page = read().portal
        if (page !in setOf(Portal.HOME, Portal.ADDONS) || LocalTool.forId(id) == null) return
        run(page) { account, owner ->
            val listed = if (page == Portal.HOME) account.home?.addons?.any { it.path == "/addons/$id" }
                else account.addons?.any { it.id == id && it.enabled }
            require(listed == true)
            val available = withContext(Dispatchers.IO) { api.myAddons() }
            val item = available.singleOrNull { it.id == id && it.enabled }
            if (item == null && active(owner)) write(read().copy(noticeId = R.string.tool_denied))
            account.copy(tool = item, addons = available.takeIf { page == Portal.ADDONS },
                loaded = item != null || page != Portal.HOME)
        }
    }

    fun closeTool() {
        val ui = read()
        write(ui.copy(account = ui.account.copy(tool = null)))
    }

    fun toggle(item: MyAddon, option: AddonOption, value: Boolean) = run(Portal.ADDONS) { account, _ ->
        require(account.addons?.contains(item) == true)
        withContext(Dispatchers.IO) { api.setAddon(item, option, value) }
        account.copy(loaded = false)
    }
    fun deskFilter(filter: DeskFilter) {
        val ui = read()
        val viewer = ui.session as? SessionSnapshot.Verified ?: return
        if (!foreground() || ui.busy || ui.inboxOpen || ui.screen != Screen.DASHBOARD ||
            !ui.adminSection.permitted(viewer.admin) || ui.adminSection !in DeskFilter.searchable ||
            !filter.valid(ui.adminSection)) return
        write(ui.copy(deskFilter = filter, adminPage = 1, cursors = emptyList(), adminContent = null, selectedOperation = null, adminError = false))
    }

    fun drill(command: AdminDrill?) {
        val ui = read()
        val user = ui.session as? SessionSnapshot.Verified ?: return
        val content = ui.adminContent ?: return
        if (command is AdminDrill.NotifyUser && (ui.userSelection != command.target ||
            ui.adminPage != command.page || ui.userQuery != command.search)) return
        if (command is AdminDrill.UserReview && ui.userSelection != command.target) return
        if (!foreground() || ui.busy || ui.inboxOpen || ui.screen != Screen.DASHBOARD ||
            !ui.adminSection.permitted(user.admin)) return
        if (command == null) {
            write(ui.copy(adminContent = content.copy(drill = null)))
            return
        }
        operation {
            val result = try {
                withContext(Dispatchers.IO) { api.drill(ui.adminSection, user.admin, user.userId, content, command) }
            } catch (_: DeskChanged) { null }
            catch (e: HttpFailure) {
                if (e.code !in setOf(404, 409)) throw e
                null
            }
            if (active(user.userId) && read().screen == Screen.DASHBOARD && read().adminContent === content) {
                when (result) {
                    null -> write(read().copy(adminContent = null, noticeId = R.string.order_changed))
                    DrillResult.Updated -> write(read().copy(adminPage = 1, cursors = emptyList(), adminContent = null, noticeId = R.string.desk_saved))
                    else -> write(read().copy(adminContent = content.copy(drill = result)))
                }
            }
        }
    }

    fun deskAction(item: DeskItem, command: DeskAction) {
        val ui = read()
        val user = ui.session as? SessionSnapshot.Verified ?: return
        if (!foreground() || ui.busy || ui.inboxOpen || ui.screen != Screen.DASHBOARD ||
            item.section != ui.adminSection || item.action(user.admin, user.userId) != command ||
            ui.adminContent?.rows?.count { it.desk == item } != 1) return
        operation {
            val notice = try {
                withContext(Dispatchers.IO) { api.applyDeskAction(user.admin, user.userId, item, command) }
                R.string.desk_saved
            } catch (_: DeskChanged) { R.string.order_changed }
            catch (e: HttpFailure) {
                if (e.code !in setOf(404, 409)) throw e
                R.string.order_changed
            }
            if (active(user.userId) && read().screen == Screen.DASHBOARD && read().adminSection == item.section)
                write(read().copy(adminPage = 1, adminContent = null, selectedOperation = null, noticeId = notice))
        }
    }

    fun filterShop(value: String, kind: String) {
        val ui = read()
        val user = ui.session as? SessionSnapshot.Verified ?: return
        if (!foreground() || ui.busy || ui.screen != Screen.DASHBOARD || !ui.adminSection.permitted(user.admin)) return
        when (ui.adminSection) {
            AdminSection.ORDERS -> if (kind.isNotEmpty() || value !in setOf("", "fulfilled", "refunded")) return
            AdminSection.PRODUCTS -> if (kind !in setOf("", "digital", "service", "addon") || value.length > 100 || value.any(Char::isISOControl)) return
            else -> return
        }
        write(ui.copy(shopFilter = value.trim(), shopKind = kind, adminPage = 1, cursors = emptyList(),
            adminContent = null, adminError = false))
    }
    fun refund(item: AdminOrder, reason: String) =
        shopWrite(AdminSection.ORDERS, { it.order == item }, R.string.order_refunded) { access ->
            api.refundOrder(access, item, reason)
        }

    fun saveItem(item: CatalogItem, name: String, price: Long, active: Boolean) =
        shopWrite(AdminSection.PRODUCTS, { it.product == item }, R.string.account_saved) { access ->
            api.updateCatalogItem(access, item, name, price, active)
        }

    private fun shopWrite(section: AdminSection, match: (AdminRow) -> Boolean, success: Int,
                          action: (AdminAccess) -> Unit) {
        val ui = read()
        val user = ui.session as? SessionSnapshot.Verified ?: return
        if (!foreground() || ui.busy || ui.inboxOpen || ui.screen != Screen.DASHBOARD || ui.adminSection != section ||
            !section.permitted(user.admin) || !user.admin.can("commerce.write") ||
            ui.adminContent?.rows?.count(match) != 1) return
        operation {
            val result = try {
                withContext(Dispatchers.IO) { action(user.admin) }
                success
            } catch (_: ShopChanged) { R.string.order_changed }
            catch (e: HttpFailure) {
                if (e.code !in setOf(404, 409)) throw e
                R.string.order_changed
            }
            if (active(user.userId) && read().screen == Screen.DASHBOARD && read().adminSection == section)
                write(read().copy(adminContent = null, adminPage = 1, cursors = emptyList(), noticeId = result))
        }
    }

    fun review(item: PendingReview, approve: Boolean, reason: String, verified: Boolean) {
        val ui = read()
        val session = ui.session as? SessionSnapshot.Verified ?: return
        if (!foreground() || ui.busy || ui.screen != Screen.DASHBOARD || ui.adminSection != item.section ||
            !item.canReview(session.admin) || ui.adminContent?.rows?.any { it.review == item } != true) return
        operation {
            withContext(Dispatchers.IO) { api.review(session.admin, item, approve, reason, verified) }
            if (active(session.userId) && read().screen == Screen.DASHBOARD && read().adminSection == item.section)
                write(read().copy(adminContent = null, noticeId = R.string.account_saved))
        }
    }
}
