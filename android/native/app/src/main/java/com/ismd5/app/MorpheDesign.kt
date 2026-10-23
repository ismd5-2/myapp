package com.ismd5.app

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.AdminGroup

internal class NativeAppearance(context: Context) {
    private val prefs=context.applicationContext.getSharedPreferences("native_appearance",Context.MODE_PRIVATE)
    var mode by mutableStateOf(prefs.getString("mode","system") ?: "system")
        private set
    var accent by mutableStateOf(prefs.getString("accent","#5877D4") ?: "#5877D4")
        private set
    fun save(nextMode: String,nextAccent: String): Boolean {
        if(nextMode !in listOf("system","light","dark") ||
            !Regex("^#[0-9a-fA-F]{6}$").matches(nextAccent)) return false
        prefs.edit().putString("mode",nextMode).putString("accent",nextAccent.uppercase()).apply()
        mode=nextMode;accent=nextAccent.uppercase()
        return true
    }
}
internal val LocalNativeAppearance=staticCompositionLocalOf<NativeAppearance> { error("NativeTheme required") }

@Composable internal fun Modifier.morpheBackdrop(): Modifier {
    val colors=MaterialTheme.colorScheme
    return background(colors.background).drawBehind {
        drawCircle(colors.primary.copy(alpha=0.045f),size.width*0.45f,
            Offset(size.width*0.08f,size.height*0.12f))
        drawCircle(colors.primary.copy(alpha=0.035f),size.width*0.40f,
            Offset(size.width*0.98f,size.height*0.52f))
        drawCircle(colors.primary.copy(alpha=0.025f),size.width*0.55f,
            Offset(size.width*0.65f,size.height*0.93f))
    }
}

@Composable internal fun MorpheCard(
    modifier: Modifier=Modifier,content: @Composable ColumnScope.()->Unit
) {
    val c=MaterialTheme.colorScheme
    Surface(modifier,shape=RoundedCornerShape(28.dp),color=Color.Transparent,
        border=BorderStroke(1.dp,c.outlineVariant.copy(alpha=0.55f))) {
        Column(Modifier.background(Brush.horizontalGradient(listOf(
            lerp(c.surface,c.primary,0.16f),lerp(c.surface,Color(0xFF00A2A7),0.07f)))),
            content=content)
    }
}

@Composable internal fun NativeSettingsButton(siteName: String) {
    var open by remember { mutableStateOf(false) }
    IconButton(onClick={open=true}) {
        Icon(painterResource(R.drawable.ic_morphe_settings),
            stringResource(R.string.native_settings),Modifier.size(24.dp))
    }
    if(open) NativeSettingsDialog(siteName) {open=false}
}

@Composable private fun NativeSettingsDialog(siteName: String,close: ()->Unit) {
    val prefs=LocalNativeAppearance.current
    val updates=LocalNativeUpdates.current
    var mode by remember { mutableStateOf(prefs.mode) }
    var accent by remember { mutableStateOf(prefs.accent) }
    val valid=Regex("^#[0-9a-fA-F]{6}$").matches(accent)
    AlertDialog(onDismissRequest=close,
        title={Text(stringResource(R.string.native_settings))},
        text={
            Column(Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement=Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.appearance_title),style=MaterialTheme.typography.titleMedium)
                listOf("system" to R.string.appearance_system,"light" to R.string.appearance_light,
                    "dark" to R.string.appearance_dark).forEach { (value,label) ->
                    Row(Modifier.fillMaxWidth().clickable {mode=value},
                        verticalAlignment=Alignment.CenterVertically) {
                        RadioButton(selected=mode==value,onClick={mode=value})
                        Text(stringResource(label))
                    }
                }
                Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
                    listOf("#5877D4","#8255C8","#087F75","#AD5A0A","#AF3672").forEach { value ->
                        Surface(onClick={accent=value},shape=CircleShape,
                            color=Color(android.graphics.Color.parseColor(value)),
                            border=if(accent.equals(value,true)) BorderStroke(3.dp,MaterialTheme.colorScheme.onSurface) else null,
                            modifier=Modifier.size(42.dp)) {
                            if(accent.equals(value,true)) Text("✓",Modifier.wrapContentSize(),color=Color.White)
                        }
                    }
                }
                OutlinedTextField(accent,{accent=it.take(7)},singleLine=true,
                    label={Text(stringResource(R.string.appearance_accent))},isError=!valid,
                    supportingText={if(!valid) Text(stringResource(R.string.appearance_invalid_color))})
                updates?.let { controller ->
                    HorizontalDivider()
                    Text(stringResource(R.string.update_title),style=MaterialTheme.typography.titleMedium)
                    Text(stringResource(R.string.update_current_version,controller.currentVersion),
                        style=MaterialTheme.typography.bodySmall)
                    Text(updateStatusText(controller.state),style=MaterialTheme.typography.bodySmall)
                    OutlinedButton(onClick={controller.check()},enabled=controller.state.phase!="checking" &&
                        controller.state.phase!="downloading",modifier=Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.update_check))
                    }
                    if(controller.state.release!=null) {
                        TextButton(onClick={close();controller.open()},modifier=Modifier.fillMaxWidth()) {
                            Text(stringResource(R.string.update_open))
                        }
                    }
                }
                Text(siteName,style=MaterialTheme.typography.labelSmall)
            }
        },
        confirmButton={TextButton(onClick={if(prefs.save(mode,accent)) close()},enabled=valid) {
            Text(stringResource(R.string.appearance_save))
        }},
        dismissButton={TextButton(onClick=close) {Text(stringResource(R.string.admin_cancel))}})
}

@Composable internal fun NativeGroupNavigation(
    selected: AdminGroup,groups: List<AdminGroup>,busy: Boolean,choose: (AdminGroup)->Unit
) {
    Surface(shape=RoundedCornerShape(40.dp),
        border=BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant),
        color=MaterialTheme.colorScheme.surface,modifier=Modifier.fillMaxWidth()) {
        NavigationBar(containerColor=Color.Transparent,tonalElevation=0.dp,
            windowInsets=WindowInsets(0,0,0,0),modifier=Modifier.padding(4.dp)) {
            groups.forEach { group ->
                val icon=when(group) {
                    AdminGroup.HOME -> R.drawable.ic_morphe_home
                    AdminGroup.WEBSITE -> R.drawable.ic_morphe_web
                    AdminGroup.BUSINESS -> R.drawable.ic_morphe_store
                    AdminGroup.OPERATIONS -> R.drawable.ic_morphe_settings
                }
                NavigationBarItem(selected=selected==group,onClick={choose(group)},enabled=!busy,
                    icon={Icon(painterResource(icon),null,Modifier.size(22.dp))},
                    label={Text(stringResource(groupLabel(group)),maxLines=2)})
            }
        }
    }
}
