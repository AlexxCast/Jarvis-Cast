package com.jarvisfit.app

import com.jarvisfit.app.data.StepMath
import org.junit.Assert.assertEquals
import org.junit.Test

class StepMathTest {
    @Test fun primaLetturaDelGiornoParteDaZero() {
        val r = StepMath.next(10_000f, "2026-12-19", "", -1f, -1f, 0)
        assertEquals(0, r.steps)
    }

    @Test fun stessoGiornoContaDallaBase() {
        assertEquals(1_500, StepMath.next(11_500f, "2026-12-19", "2026-12-19", 10_000f, 11_000f, 1_000).steps)
    }

    @Test fun nuovoGiornoRiparteDallUltimaLettura() {
        val r = StepMath.next(12_300f, "2026-12-20", "2026-12-19", 10_000f, 12_000f, 2_000)
        assertEquals(12_000f, r.base)
        assertEquals(300, r.steps)
    }

    @Test fun riavvioDelTelefonoNonPerdeIPassi() {
        // dopo il riavvio il sensore riparte da 0: i 4000 già salvati restano e si aggiungono i nuovi
        assertEquals(4_120, StepMath.next(120f, "2026-12-19", "2026-12-19", 10_000f, 14_000f, 4_000).steps)
    }

    @Test fun dopoIlRiavvioLeLettureSuccessiveContinuano() {
        val dopo = StepMath.next(120f, "2026-12-19", "2026-12-19", 10_000f, 14_000f, 4_000)
        // base negativa: prima veniva scambiata per "nessuna base" e i passi ripartivano quasi da zero
        val poi = StepMath.next(200f, "2026-12-19", "2026-12-19", dopo.base, 120f, dopo.steps)
        assertEquals(4_200, poi.steps)
    }
}
