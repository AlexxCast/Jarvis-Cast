package com.jarvisfit.app.device

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.jarvisfit.app.JarvisApp
import com.jarvisfit.app.data.Settings
import com.jarvisfit.app.data.StepMath
import com.jarvisfit.app.data.Store
import com.jarvisfit.app.net.Cloud
import kotlinx.coroutines.launch

/**
 * Contapassi del telefono (19/12/2026). Prima viveva solo dentro il servizio di ascolto: con l'ascolto spento,
 * dopo un riavvio o un aggiornamento dell'app i passi non venivano più segnati e restava solo l'inserimento a mano.
 * Adesso: il servizio continua a leggerli quando è acceso, ma si leggono anche ogni volta che si apre l'app,
 * e da Health Connect (Google Fit, orologio…) se c'è il permesso. Al server va sempre il valore più alto.
 */
object StepCounter {
    private var lastSavedSteps = -1
    private var lastSaveTime = 0L

    fun hasPermission(ctx: Context): Boolean = Build.VERSION.SDK_INT < 29 ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED

    /** Una lettura del sensore: aggiorna la base e salva/manda i passi di oggi (al massimo ogni 50 passi o 2 minuti). */
    fun onRaw(raw: Float, force: Boolean = false) {
        val today = Store.today()
        val r = StepMath.next(raw, today, Settings.stepBaseDate, Settings.stepBaseValue, Settings.stepLastRaw,
            Store.diary.steps[today] ?: 0)
        Settings.stepBaseValue = r.base
        Settings.stepBaseDate = today
        Settings.stepLastRaw = raw
        val now = System.currentTimeMillis()
        if (r.steps != lastSavedSteps && (force || r.steps - lastSavedSteps >= 50 || now - lastSaveTime > 120_000)) {
            save(today, r.steps)
            lastSavedSteps = r.steps
            lastSaveTime = now
        }
    }

    /** Legge il sensore una volta sola (all'apertura dell'app), anche con l'ascolto spento. */
    fun readOnce(ctx: Context) {
        val sm = ctx.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
        val sensor = sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) ?: return
        val main = Handler(Looper.getMainLooper())
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                sm.unregisterListener(this)
                main.removeCallbacksAndMessages(null)
                onRaw(event.values[0], force = true)
            }
            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
        }
        if (sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL)) {
            main.postDelayed({ sm.unregisterListener(listener) }, 15_000)
        }
    }

    /** Passi di oggi da Health Connect: se sono di più di quelli del sensore, valgono quelli. */
    suspend fun syncHealthConnect(ctx: Context) {
        val today = Store.today()
        val hc = HealthLink.stepsToday(ctx) ?: return
        if (hc > (Store.diary.steps[today] ?: 0)) save(today, hc)
    }

    private fun save(date: String, steps: Int) {
        val prev = Store.diary.steps[date] ?: 0
        if (steps > prev) Store.setSteps(date, steps)
        if (Settings.cloudEnabled) JarvisApp.scope.launch { Cloud.sendSteps(date, maxOf(steps, prev)) }
    }
}
