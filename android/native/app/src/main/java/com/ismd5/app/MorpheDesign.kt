package com.ismd5.app

import android.content.Context
import androidx.core.content.edit
import androidx.core.graphics.toColorInt
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ismd5.core.AdminGroup

internal const val DEFAULT_ACCENT = "#3657C8"
internal val AccentPattern = Regex("^#[0-9a-fA-F]{6}$")

internal class NativeAppearance(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("native_appearance", Context.MODE_PRIVATE)
    var mode by mutableStateOf(prefs.getString("mode", "system") ?: "system")
        private set
    var accent by mutableStateOf(prefs.getString("accent", null)?.takeIf(AccentPattern::matches) ?: DEFAULT_ACCENT)
        private set
    fun save(nextMode: String, nextAccent: String): Boolean {
        if (nextMode !in listOf("system", "light", "dark") || !AccentPattern.matches(nextAccent)) return false
        prefs.edit {
            putString("mode", nextMode)
            putString("accent", nextAccent.uppercase())
        }
        mode = nextMode
        accent = nextAccent.uppercase()
        return true
    }
}

internal val LocalNativeAppearance = staticCompositionLocalOf<NativeAppearance> { error("NativeTheme required") }
internal val Ink = Color(0xFF142342)
private val day = lightColorScheme(
    background = Color(0xFFF3F5FA), onBackground = Ink, surface = Color.White, onSurface = Ink,
    surfaceVariant = Color(0xFFEDF1F8), onSurfaceVariant = Color(0xFF52617B),
    surfaceContainer = Color.White, surfaceContainerHigh = Color(0xFFF6F8FE),
    outline = Color(0xFF76859C), outlineVariant = Color(0xFFDCE2EE),
    error = Color(0xFFB3293B)
)
private val night = darkColorScheme(
    background = Color(0xFF0C1322), onBackground = Color(0xFFF1F5FF),
    surface = Color(0xFF161F32), onSurface = Color(0xFFF1F5FF),
    surfaceVariant = Color(0xFF202D44), onSurfaceVariant = Color(0xFFAFBED8),
    surfaceContainer = Color(0xFF1A263C), surfaceContainerHigh = Color(0xFF202D44),
    outline = Color(0xFF8394AE), outlineVariant = Color(0xFF303E56),
    error = Color(0xFFFFA9B0)
)

// Keep custom accents legible both as foreground labels and as filled actions.
internal fun nativePalette(dark: Boolean, hex: String): ColorScheme {
    val base = if (dark) night else day
    val raw = Color(hex.toColorInt())
    var accent = raw
    val target = if (dark) Color.White else Color.Black
    for (step in 1..20) {
        if (if (dark) accent.luminance() >= 0.43f else accent.luminance() <= 0.15f) break
        accent = lerp(raw, target, step / 20f)
    }
    val soft = lerp(base.surface, accent, if (dark) 0.16f else 0.1f)
    return base.copy(primary = accent, onPrimary = if (dark) Ink else Color.White,
        primaryContainer = soft, onPrimaryContainer = base.onSurface,
        secondary = accent, onSecondary = if (dark) Ink else Color.White,
        secondaryContainer = soft, onSecondaryContainer = base.onSurface, surfaceTint = accent)
}

@Composable internal fun darkAppearance(mode: String): Boolean = when (mode) {
    "dark" -> true
    "light" -> false
    else -> isSystemInDarkTheme()
}

@Composable internal fun NativeTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val preferences = remember(context) { NativeAppearance(context) }
    val dark = darkAppearance(preferences.mode)
    val colors = remember(dark, preferences.accent) { nativePalette(dark, preferences.accent) }
    val view = LocalView.current
    val window = (context as? android.app.Activity)?.window
    if (window != null && !view.isInEditMode) SideEffect {
        val controller = WindowCompat.getInsetsController(window, view)
        controller.isAppearanceLightStatusBars = !dark
        controller.isAppearanceLightNavigationBars = !dark
    }
    val type = MaterialTheme.typography
    CompositionLocalProvider(LocalNativeAppearance provides preferences, LocalContentColor provides colors.onBackground) {
        MaterialTheme(
            colorScheme = colors,
            shapes = Shapes(extraSmall = RoundedCornerShape(10.dp), small = RoundedCornerShape(14.dp),
                medium = RoundedCornerShape(18.dp), large = RoundedCornerShape(22.dp),
                extraLarge = RoundedCornerShape(26.dp)),
            typography = Typography(
                headlineLarge = type.headlineLarge.copy(fontWeight = FontWeight.Bold, fontSize = 28.sp,
                    lineHeight = 35.sp, letterSpacing = (-0.6).sp),
                headlineSmall = type.headlineSmall.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp),
                titleLarge = type.titleLarge.copy(fontWeight = FontWeight.SemiBold),
                titleMedium = type.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                titleSmall = type.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                labelLarge = type.labelLarge.copy(fontWeight = FontWeight.SemiBold, fontSize = 15.sp),
                bodyMedium = type.bodyMedium.copy(lineHeight = 21.sp)
            ), content = content
        )
    }
}

@Composable internal fun Modifier.morpheBackdrop(): Modifier {
    val c = MaterialTheme.colorScheme
    return background(Brush.verticalGradient(listOf(lerp(c.background, c.primary, 0.055f), c.background)))
}

@Composable internal fun MorpheCard(
    modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit
) {
    val c = MaterialTheme.colorScheme
    Surface(modifier, shape = MaterialTheme.shapes.large, color = c.surface,
        border = BorderStroke(1.dp, c.outlineVariant.copy(alpha = 0.78f))) {
        Column(Modifier.background(Brush.linearGradient(listOf(c.surface, lerp(c.surface, c.primary, 0.024f)))),
            content = content)
    }
}

@Composable internal fun MorphePanel(content: @Composable ColumnScope.() -> Unit) {
    MorpheCard(Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content)
    }
}

@Composable internal fun AppMark(size: Int = 40) {
    Icon(painterResource(R.drawable.ic_app), null, Modifier.size(size.dp).clip(RoundedCornerShape(30)),
        tint = Color.Unspecified)
}

@Composable internal fun Glyph(icon: Int, description: Int? = null, size: Int = 22) {
    Icon(painterResource(icon), contentDescription = description?.let { stringResource(it) }, Modifier.size(size.dp))
}

@Composable internal fun IconTile(icon: Int) {
    val c = MaterialTheme.colorScheme
    Surface(shape = MaterialTheme.shapes.small, color = c.primaryContainer, contentColor = c.primary) {
        Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) { Glyph(icon, size = 21) }
    }
}

// Echo the cut diamond of the launcher. The edge motif is decorative, never a data chart.
@Composable internal fun MorpheBanner(content: @Composable ColumnScope.() -> Unit) {
    val accent = MaterialTheme.colorScheme.primary
    val mint = Color(0xFF64E7C6)
    Box(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.extraLarge)
        .background(Brush.linearGradient(listOf(Ink, lerp(Ink, accent, 0.38f))))) {
        Canvas(Modifier.matchParentSize()) {
            val cx = size.width * 0.91f
            val cy = size.height * 0.25f
            val unit = size.minDimension * 0.075f
            for (i in 1..13) {
                val radius = unit * i
                val path = Path().apply {
                    moveTo(cx - radius, cy)
                    lineTo(cx, cy - radius * 0.74f)
                    lineTo(cx + radius, cy)
                    lineTo(cx, cy + radius * 0.74f)
                    close()
                }
                drawPath(path, mint.copy(alpha = if (i == 4) 0.55f else 0.14f),
                    style = Stroke(width = (if (i == 4) 1.8.dp else 0.9.dp).toPx()))
            }
            drawCircle(mint, 3.dp.toPx(), Offset(cx - unit * 4, cy))
        }
        CompositionLocalProvider(LocalContentColor provides Color.White) {
            Column(Modifier.fillMaxWidth().padding(20.dp), content = content)
        }
    }
}

@Composable internal fun NativeGroupNavigation(
    selected: AdminGroup, groups: List<AdminGroup>, busy: Boolean, choose: (AdminGroup) -> Unit
) {
    val c = MaterialTheme.colorScheme
    Surface(shape = RoundedCornerShape(28.dp), border = BorderStroke(1.dp, c.outlineVariant),
        color = c.surface, modifier = Modifier.fillMaxWidth()) {
        NavigationBar(containerColor = Color.Transparent, tonalElevation = 0.dp,
            windowInsets = WindowInsets(0, 0, 0, 0)) {
            groups.forEach { group ->
                val icon = when (group) {
                    AdminGroup.HOME -> R.drawable.ic_morphe_home
                    AdminGroup.WEBSITE -> R.drawable.ic_morphe_web
                    AdminGroup.BUSINESS -> R.drawable.ic_morphe_store
                    AdminGroup.CONNECTIONS -> R.drawable.ic_connections
                    AdminGroup.INFRA -> R.drawable.ic_storage
                    AdminGroup.OPERATIONS -> R.drawable.ic_layers
                }
                NavigationBarItem(selected = selected == group, onClick = { choose(group) }, enabled = !busy,
                    colors = NavigationBarItemDefaults.colors(indicatorColor = c.primary,
                        selectedIconColor = c.onPrimary, selectedTextColor = c.primary),
                    icon = { Glyph(icon, size = 21) },
                    label = { Text(stringResource(groupLabel(group)), maxLines = 2, overflow = TextOverflow.Ellipsis) })
            }
        }
    }
}
