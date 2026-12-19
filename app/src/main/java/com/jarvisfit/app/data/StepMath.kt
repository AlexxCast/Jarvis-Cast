package com.jarvisfit.app.data

/**
 * Conti del contapassi, senza Android (testabili). Il sensore TYPE_STEP_COUNTER dà i passi totali dall'ultimo
 * riavvio del telefono: i passi di oggi sono la lettura meno una "base" fissata al primo valore visto oggi.
 */
object StepMath {
    data class Result(val base: Float, val steps: Int)

    /**
     * @param raw lettura del sensore adesso
     * @param baseDate giorno a cui si riferisce la base salvata
     * @param base base salvata (dopo un riavvio può essere negativa)
     * @param lastRaw ultima lettura salvata (-1 se non c'è)
     * @param stored passi di oggi già salvati (anche a mano)
     */
    fun next(raw: Float, today: String, baseDate: String, base: Float, lastRaw: Float, stored: Int): Result {
        val newBase = when {
            // nuovo giorno: i passi dall'ultima lettura in poi contano per oggi
            // (la base può essere negativa dopo un riavvio: "non c'è" lo dice solo baseDate vuota)
            baseDate != today -> if (lastRaw in 0f..raw) lastRaw else raw
            // telefono riavviato: il sensore riparte da zero, quindi i passi di oggi sono quelli già salvati più raw
            raw < lastRaw -> -stored.toFloat()
            else -> base
        }
        return Result(newBase, (raw - newBase).toInt().coerceAtLeast(0))
    }
}
