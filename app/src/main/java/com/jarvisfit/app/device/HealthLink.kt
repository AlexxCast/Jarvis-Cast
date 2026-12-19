package com.jarvisfit.app.device

import android.content.Context
import androidx.activity.result.contract.ActivityResultContract
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.jarvisfit.app.net.Cloud
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * Battito dal polso (28/11/2026). Alessio: "basta che esista l'architettura: appena lo connetto a un orologio X parte".
 * Health Connect è il punto d'incontro di Android: Samsung Health, Fitbit, Mi Fitness, Garmin, Pixel Watch, Amazfit…
 * ci scrivono il battito. Kestra lo legge ogni 5 minuti (servizio in ascolto) e lo manda a POST /api/salute; il server
 * decide se avvisare (server/src/salute.js). Senza Health Connect o senza permesso non fa niente e non consuma.
 */
object HealthLink {
    val PERMISSIONS = setOf(
        HealthPermission.getReadPermission(HeartRateRecord::class),
        HealthPermission.getReadPermission(StepsRecord::class),
    )
    private var lastSentAt = 0L

    fun available(ctx: Context): Boolean =
        runCatching { HealthConnectClient.getSdkStatus(ctx) == HealthConnectClient.SDK_AVAILABLE }.getOrDefault(false)

    fun permissionContract(): ActivityResultContract<Set<String>, Set<String>> =
        PermissionController.createRequestPermissionResultContract()

    suspend fun granted(ctx: Context): Boolean = runCatching {
        if (!available(ctx)) return false
        HealthConnectClient.getOrCreate(ctx).permissionController.getGrantedPermissions()
            .contains(HealthPermission.getReadPermission(HeartRateRecord::class))
    }.getOrDefault(false)

    /** "assente" (niente Health Connect), "da-autorizzare", "attivo": per Impostazioni. */
    suspend fun status(ctx: Context): String = when {
        !available(ctx) -> "assente"
        !granted(ctx) -> "da-autorizzare"
        else -> "attivo"
    }

    /** Legge i battiti dall'ultimo invio (al massimo 30 minuti indietro) e li manda al server. */
    suspend fun sync(ctx: Context) {
        if (!granted(ctx)) return
        val client = HealthConnectClient.getOrCreate(ctx)
        val now = Instant.now()
        val from = Instant.ofEpochMilli(maxOf(lastSentAt, now.toEpochMilli() - 30 * 60_000L))
        val beats = runCatching {
            client.readRecords(ReadRecordsRequest(HeartRateRecord::class, timeRangeFilter = TimeRangeFilter.between(from, now)))
                .records.flatMap { r -> r.samples.map { it.time.toEpochMilli() to it.beatsPerMinute } }
        }.getOrDefault(emptyList())
        if (beats.isEmpty()) return
        // Passi negli ultimi 10 minuti: con l'allenamento un battito alto è normale.
        val steps10 = runCatching {
            client.readRecords(ReadRecordsRequest(StepsRecord::class, timeRangeFilter = TimeRangeFilter.between(now.minusSeconds(600), now)))
                .records.sumOf { it.count }
        }.getOrNull()
        if (Cloud.sendHeart(beats.sortedBy { it.first }.takeLast(200), steps10)) lastSentAt = now.toEpochMilli()
    }

    /** Passi di oggi secondo Health Connect (Google Fit, Samsung Health, orologio…); null se non c'è o senza permesso. */
    suspend fun stepsToday(ctx: Context): Int? = runCatching {
        if (!available(ctx)) return null
        val client = HealthConnectClient.getOrCreate(ctx)
        val perm = HealthPermission.getReadPermission(StepsRecord::class)
        if (perm !in client.permissionController.getGrantedPermissions()) return null
        val start = LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant()
        val res = client.aggregate(AggregateRequest(setOf(StepsRecord.COUNT_TOTAL), TimeRangeFilter.between(start, Instant.now())))
        res[StepsRecord.COUNT_TOTAL]?.toInt()
    }.getOrNull()
}
