package gov.taskmgmt.app.core.designsystem

import android.content.Context
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import gov.taskmgmt.app.ui.AppTypography

/** Tokens mirror design/tokens.json v2 so Web and Android stay visually aligned. */
object GovPalette {
    val Forest = Color(0xFF002623); val Emerald = Color(0xFF094239); val Mountain = Color(0xFF428177)
    val Gold = Color(0xFFB9A779); val Sand = Color(0xFF988561); val Ivory = Color(0xFFEDEBE0)
    val Damascus = Color(0xFF6B1F2A); val Cherry = Color(0xFF4A151E); val Umber = Color(0xFF260F14)
    val Stone = Color(0xFF3D3A3B); val Charcoal = Color(0xFF161616); val White = Color(0xFFFFFFFF)
}

@Immutable
data class SemanticColors(
    val background: Color, val surface: Color, val surfaceMuted: Color, val border: Color,
    val text: Color, val textMuted: Color, val primary: Color, val onPrimary: Color,
    val success: Color, val successSoft: Color, val danger: Color, val dangerSoft: Color,
    val warning: Color, val warningSoft: Color, val info: Color, val infoSoft: Color,
    val bubbleOwn: Color, val bubbleOther: Color,
    /** Brand chrome is fixed and never follows the wallpaper/dynamic colour. */
    val brand: Color = GovPalette.Forest, val brandAccent: Color = GovPalette.Gold,
)

val LightSemantic = SemanticColors(
    background = Color(0xFFF5F3EC), surface = GovPalette.White, surfaceMuted = GovPalette.Ivory, border = Color(0xFFDAD5C8),
    text = GovPalette.Charcoal, textMuted = Color(0xFF4F4C4D), primary = GovPalette.Emerald, onPrimary = GovPalette.White,
    success = Color(0xFF1F6B52), successSoft = Color(0xFFDCEDE6), danger = GovPalette.Damascus, dangerSoft = Color(0xFFF3DEE1),
    warning = Color(0xFF7A5A12), warningSoft = Color(0xFFF4E8C8), info = GovPalette.Stone, infoSoft = Color(0xFFE7E5E1),
    bubbleOwn = Color(0xFFDCEBE7), bubbleOther = GovPalette.White,
)
val DarkSemantic = SemanticColors(
    background = Color(0xFF0E1211), surface = Color(0xFF161C1B), surfaceMuted = Color(0xFF1E2625), border = Color(0xFF2F3A38),
    text = GovPalette.Ivory, textMuted = Color(0xFFB9B4A8), primary = GovPalette.Mountain, onPrimary = GovPalette.White,
    success = Color(0xFF7CC3A6), successSoft = Color(0xFF123329), danger = Color(0xFFE49AA4), dangerSoft = Color(0xFF3A161C),
    warning = Color(0xFFE2C077), warningSoft = Color(0xFF35290F), info = Color(0xFFC9C5BC), infoSoft = Color(0xFF262A29),
    bubbleOwn = Color(0xFF1D3A35), bubbleOther = Color(0xFF1E2625),
)

object Spacing { val xs = 4.dp; val sm = 8.dp; val md = 12.dp; val lg = 16.dp; val xl = 24.dp; val xxl = 32.dp }
object Radius { val sm = 6.dp; val md = 10.dp; val lg = 14.dp; val pill = 999.dp }

val LocalGov = staticCompositionLocalOf { LightSemantic }

enum class ThemeMode(val label: String) { Light("نهاري"), Dark("ليلي"), System("حسب النظام") }

/** A non-sensitive display preference only. */
object ThemePreference {
    private const val FILE = "gov_ui_preferences"; private const val KEY = "theme"
    fun read(context: Context): ThemeMode = runCatching { ThemeMode.valueOf(context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(KEY, ThemeMode.System.name)!!) }.getOrDefault(ThemeMode.System)
    fun write(context: Context, mode: ThemeMode) { context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString(KEY, mode.name).apply() }
}

@Composable
fun GovTheme(mode: ThemeMode, content: @Composable () -> Unit) {
    val dark = when (mode) { ThemeMode.Light -> false; ThemeMode.Dark -> true; ThemeMode.System -> isSystemInDarkTheme() }
    val c = if (dark) DarkSemantic else LightSemantic
    // No dynamic colour: the government identity must not follow the phone wallpaper.
    val scheme = if (dark) darkColorScheme(primary = c.primary, onPrimary = c.onPrimary, secondary = GovPalette.Gold, background = c.background, surface = c.surface,
        surfaceVariant = c.surfaceMuted, onBackground = c.text, onSurface = c.text, onSurfaceVariant = c.textMuted, outline = c.border, error = c.danger, errorContainer = c.dangerSoft, primaryContainer = GovPalette.Emerald, onPrimaryContainer = GovPalette.White)
    else lightColorScheme(primary = c.primary, onPrimary = c.onPrimary, secondary = GovPalette.Sand, background = c.background, surface = c.surface,
        surfaceVariant = c.surfaceMuted, onBackground = c.text, onSurface = c.text, onSurfaceVariant = c.textMuted, outline = c.border, error = c.danger, errorContainer = c.dangerSoft, primaryContainer = c.successSoft, onPrimaryContainer = GovPalette.Forest)
    CompositionLocalProvider(LocalGov provides c) { MaterialTheme(colorScheme = scheme, typography = AppTypography, content = content) }
}
