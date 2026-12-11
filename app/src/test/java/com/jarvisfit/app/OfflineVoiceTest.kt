package com.jarvisfit.app

import com.jarvisfit.app.net.OfflineVoice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineVoiceTest {
    @Test fun apreAppSenzaRete() {
        val r = OfflineVoice.answer("Kestra, apri WhatsApp", "10:00")
        assertEquals(listOf("open_app" to "whatsapp"), r.device)
    }

    @Test fun apreConArticolo() {
        assertEquals(listOf("open_app" to "impostazioni"), OfflineVoice.answer("apri le impostazioni.", "10:00").device)
    }

    @Test fun chiamaUnContatto() {
        assertEquals(listOf("call" to "mamma"), OfflineVoice.answer("ehi kestra chiama mamma", "10:00").device)
    }

    @Test fun ora() {
        val r = OfflineVoice.answer("che ore sono?", "09:41")
        assertTrue(r.text.contains("09:41"))
        assertTrue(r.device.isEmpty())
    }

    @Test fun restoNonBlocca() {
        val r = OfflineVoice.answer("raccontami una barzelletta", "10:00")
        assertTrue(r.device.isEmpty())
        assertTrue(r.text.contains("telefono funziona"))
    }
}
