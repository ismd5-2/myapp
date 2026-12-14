package com.ismd5.app

import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.unit.dp
import com.ismd5.core.*
import org.junit.*
import org.junit.runner.RunWith
import org.robolectric.*
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],qualifiers="vi-w390dp-h844dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MorpheComposeTest {
    @get:Rule val compose=createEmptyComposeRule()
    private lateinit var controller: ActivityController<ComponentActivity>
    private lateinit var activity: ComponentActivity
    @Before fun setup() {
        controller=Robolectric.buildActivity(ComponentActivity::class.java).setup()
        activity=controller.get()
        activity.enableEdgeToEdge()
    }
    @After fun finish() {controller.pause().stop().destroy()}

    @Composable private fun dashboard(access: AdminAccess=AdminAccess(true,setOf("*"))) {
        AdminDashboard(
            padding=PaddingValues(),siteName="ismd5",access=access,
            section=AdminSection.OVERVIEW,page=1,
            data=AdminContent(listOf(AdminRow("users","42"),AdminRow("admins","2")),
                listOf(AdminRow("Dữ liệu kiểm thử giao diện","UI fixture"))),
            busy=false,failed=false,select={},changePage={},retry={},refreshSession={},logout={},
            changeSiteName={},updateSitePreferences={},saveSeoDraft={_,_->},updateAnnouncement={},
            userQuery="",selectedUser=null,userActivity=null,userActivityError=false,
            searchUsers={},selectUser={},backToUsers={},retryUserActivity={},canWriteUsers=false,
            currentUserId="fixture",updateUser={_,_->})
    }
    private fun capture(mode: String) {
        NativeAppearance(activity).save(mode,"#5877D4")
        var screen by mutableStateOf("login")
        val release=UpdateManifest(14,"0.5.2","https://updates.example.org/update.apk","a".repeat(64),45298483)
        activity.setContent {
            NativeTheme {
                Assert.assertEquals(MaterialTheme.colorScheme.onBackground,LocalContentColor.current)
                when(screen) {
                    "dashboard" -> dashboard()
                    "download" -> NativeUpdateScreen("ismd5","0.5.1-Morphe",
                        NativeUpdateState("downloading",release,43939528),{},{},{},{})
                    "installing" -> NativeUpdateScreen("ismd5","0.5.1-Morphe",
                        NativeUpdateState("installing",release,45298483),{},{},{},{})
                    else -> AuthFrame(PaddingValues(),
                        stringResource(if(screen=="login") R.string.welcome_back else R.string.register),
                        stringResource(if(screen=="login") R.string.login_intro else R.string.register_intro),
                        false,"ismd5") {
                        if(screen=="register") AuthField(R.string.name,"",true) {}
                        AuthField(R.string.email,"",true,email=true) {}
                        AuthField(R.string.password,"",true,secret=true) {}
                        if(screen=="register") {
                            PasswordValidation("")
                            AuthField(R.string.confirm_password,"",true,secret=true) {}
                        }
                        AuthAction(if(screen=="login") R.string.login else R.string.register,false,false) {}
                    }
                }
            }
        }
        for(name in listOf("login","register","dashboard","download","installing")) {
            compose.runOnIdle {screen=name}
            compose.waitForIdle()
            val view=activity.window.decorView
            val bitmap=android.graphics.Bitmap.createBitmap(view.width,view.height,android.graphics.Bitmap.Config.ARGB_8888)
            compose.runOnIdle {view.draw(android.graphics.Canvas(bitmap))}
            Assert.assertTrue(bitmap.width>0 && bitmap.height>0)
            val target=File("build/reports/morphe-ui/$mode-$name.png")
            target.parentFile!!.mkdirs()
            target.outputStream().use {bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}
        }
    }
    @Test fun lightScreens()=capture("light")
    @Test fun darkScreens()=capture("dark")
    @Test fun permissionsHideUnavailableBottomDestinations() {
        activity.setContent {NativeTheme {dashboard(AdminAccess(true,emptySet()))}}
        compose.onNodeWithText(activity.getString(R.string.admin_group_operations)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.admin_group_website)).assertDoesNotExist()
        compose.onNodeWithText(activity.getString(R.string.admin_group_business)).assertDoesNotExist()
    }
}
