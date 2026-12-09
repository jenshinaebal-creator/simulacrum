package com.ollie.simulacrum.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LightColors = lightColorScheme(
    primary = Color(0xFF5A4BD6),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFECE9FF),
    onPrimaryContainer = Color(0xFF1B1B20),
    secondary = Color(0xFF5F5B71),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFE8E5F4),
    onSecondaryContainer = Color(0xFF1B1B20),
    background = Color(0xFFF4F3EE),
    onBackground = Color(0xFF1B1B20),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1B1B20),
    surfaceVariant = Color(0xFFF0EFEA),
    onSurfaceVariant = Color(0xFF71717B),
    surfaceContainer = Color(0xFFF0EFEA),
    surfaceContainerHigh = Color(0xFFE8E7E1),
    outline = Color(0xFFCFCCC2),
    outlineVariant = Color(0xFFE2E0D8),
    error = Color(0xFFBD3B32),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFFDEBEA),
    onErrorContainer = Color(0xFF5F1611),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFA495FF),
    onPrimary = Color(0xFF14101F),
    primaryContainer = Color(0xFF221D3D),
    onPrimaryContainer = Color(0xFFEAE9F1),
    secondary = Color(0xFFB6B1C9),
    onSecondary = Color(0xFF1B1B20),
    secondaryContainer = Color(0xFF2A2735),
    onSecondaryContainer = Color(0xFFEAE9F1),
    background = Color(0xFF0C0C10),
    onBackground = Color(0xFFEAE9F1),
    surface = Color(0xFF141419),
    onSurface = Color(0xFFEAE9F1),
    surfaceVariant = Color(0xFF1B1B22),
    onSurfaceVariant = Color(0xFF9C9BAB),
    surfaceContainer = Color(0xFF17171D),
    surfaceContainerHigh = Color(0xFF1F1F27),
    outline = Color(0xFF383744),
    outlineVariant = Color(0xFF26252F),
    error = Color(0xFFFF7B72),
    onError = Color(0xFF2A0907),
    errorContainer = Color(0xFF2A1618),
    onErrorContainer = Color(0xFFFFDAD6),
)

@Composable
fun SimulacrumTheme(darkTheme: Boolean, content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        content = content,
    )
}
