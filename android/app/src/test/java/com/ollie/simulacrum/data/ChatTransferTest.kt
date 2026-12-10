package com.ollie.simulacrum.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class ChatTransferTest {
    private fun resource(name: String): String =
        checkNotNull(javaClass.classLoader?.getResourceAsStream(name)) { "missing $name" }
            .bufferedReader()
            .use { it.readText() }

    @Test
    fun readsWebExportFile() {
        val sim = ChatTransfer.parse(resource("web-export.json"))

        assertEquals("The Rain Over Ash Street", sim.title)
        assertTrue(sim.systemPrompt.contains("noir narrator"))
        assertEquals("mock-model", sim.model)
        assertEquals(0.8f, sim.temperature!!, 0.001f)
        assertEquals(2, sim.messages.size)
        assertEquals("user", sim.messages[0].role)
        assertEquals("assistant", sim.messages[1].role)
        assertTrue(sim.messages.all { it.createdAt > 0 })
        assertTrue(sim.id.isNotBlank())
    }

    @Test
    fun acceptsBareSimulationWithIsoDates() {
        val sim = ChatTransfer.parse(
            """{"title":"Bare","messages":[{"role":"user","content":"Hi","createdAt":"2026-12-09T16:00:00Z"}]}""",
        )

        assertEquals("Bare", sim.title)
        assertEquals(1, sim.messages.size)
        assertEquals(Instant.parse("2026-12-09T16:00:00Z").toEpochMilli(), sim.messages[0].createdAt)
        assertNull(sim.temperature)
    }

    @Test
    fun rejectsOtherFiles() {
        val error = runCatching {
            ChatTransfer.parse("""{"format":"something.else","messages":[]}""")
        }.exceptionOrNull()

        assertTrue(error is ChatTransferException)
    }

    @Test
    fun rejectsNewerEnvelope() {
        val error = runCatching {
            ChatTransfer.parse(
                """{"format":"simulacrum.chat","version":2,"simulation":{"messages":[{"role":"user","content":"x"}]}}""",
            )
        }.exceptionOrNull()

        assertTrue(error is ChatTransferException)
    }

    @Test
    fun skipsNonConversationTurns() {
        val sim = ChatTransfer.parse(
            """{"format":"simulacrum.chat","version":1,"simulation":{"title":"T","messages":[
               {"role":"system","content":"x"},
               {"role":"user","content":" "},
               {"role":"assistant","content":"ok"}
            ]}}""",
        )

        assertEquals(1, sim.messages.size)
        assertEquals("assistant", sim.messages[0].role)
    }
}
