package com.jarvisfit.app.ui

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.provider.Settings as AndroidSettings
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.drawable.toBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Un'app del telefono per la Home di riserva. */
private class OfflineApp(val name: String, val pkg: String, val icon: ImageBitmap?)

private fun loadApps(ctx: Context): List<OfflineApp> = runCatching {
    val pm = ctx.packageManager
    val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val seen = HashSet<String>()
    pm.queryIntentActivities(launcher, 0)
        .filter { it.activityInfo.packageName != ctx.packageName && seen.add(it.activityInfo.packageName) }
        .map { ri ->
            val icon = runCatching { ri.loadIcon(pm).toBitmap(96, 96, Bitmap.Config.ARGB_8888).asImageBitmap() }.getOrNull()
            OfflineApp(ri.loadLabel(pm).toString().trim().ifBlank { ri.activityInfo.packageName }, ri.activityInfo.packageName, icon)
        }
        .sortedBy { it.name.lowercase() }
}.getOrDefault(emptyList())

private fun launch(ctx: Context, intent: Intent) {
    runCatching { ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

/**
 * Home di riserva, tutta sul telefono (11/12/2026): si vede solo quando la pagina di Kestra non si può caricare
 * (niente rete e nessuna copia salvata). Con Kestra come App Home di Android il telefono resta sempre usabile:
 * app, Telefono, Impostazioni e Wi-Fi funzionano senza server. Quando la rete torna, Kestra si ricarica da sola.
 */
@Composable
fun OfflineHome(onRetry: () -> Unit) {
    val ctx = LocalContext.current
    var apps by remember { mutableStateOf<List<OfflineApp>>(emptyList()) }
    LaunchedEffect(Unit) { apps = withContext(Dispatchers.IO) { loadApps(ctx) } }
    val green = Color(0xFF39FF14)
    Column(
        Modifier.fillMaxSize().background(Color(0xFF07040D)).padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Text("◆ KESTRA", color = green, fontWeight = FontWeight.Bold, fontSize = 18.sp, letterSpacing = 3.sp)
        Spacer(Modifier.height(6.dp))
        Box(
            Modifier.fillMaxWidth().background(Color(0x33A855F7), RoundedCornerShape(12.dp)).padding(10.dp),
        ) {
            Text(
                "Senza rete: il telefono funziona lo stesso. Kestra torna da sola appena c'è connessione.",
                color = Color(0xFFE9D5FF), fontSize = 14.sp,
            )
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { launch(ctx, Intent(Intent.ACTION_DIAL)) }, modifier = Modifier.weight(1f)) { Text("Telefono", maxLines = 1) }
            OutlinedButton(onClick = { launch(ctx, Intent(AndroidSettings.ACTION_WIFI_SETTINGS)) }, modifier = Modifier.weight(1f)) { Text("Wi-Fi", maxLines = 1) }
            OutlinedButton(onClick = { launch(ctx, Intent(AndroidSettings.ACTION_SETTINGS)) }, modifier = Modifier.weight(1f)) { Text("Impost.", maxLines = 1) }
        }
        Spacer(Modifier.height(6.dp))
        OutlinedButton(onClick = onRetry, modifier = Modifier.fillMaxWidth()) { Text("Riprova a caricare Kestra") }
        Spacer(Modifier.height(10.dp))
        LazyVerticalGrid(columns = GridCells.Fixed(4), modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            items(apps, key = { it.pkg }) { app ->
                Column(
                    Modifier.clickable {
                        ctx.packageManager.getLaunchIntentForPackage(app.pkg)?.let { launch(ctx, it) }
                    }.padding(4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    if (app.icon != null) Image(app.icon, contentDescription = null, modifier = Modifier.size(48.dp))
                    else Box(Modifier.size(48.dp).background(Color(0x3339FF14), RoundedCornerShape(14.dp)))
                    Text(
                        app.name, color = MaterialTheme.colorScheme.onSurface, fontSize = 11.sp, maxLines = 1,
                        overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 4.dp),
                    )
                }
            }
        }
    }
}

/** true se il telefono ha una rete con internet. */
fun hasInternet(ctx: Context): Boolean = runCatching {
    val cm = ctx.getSystemService(android.net.ConnectivityManager::class.java)
    val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
    caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
}.getOrDefault(false)

