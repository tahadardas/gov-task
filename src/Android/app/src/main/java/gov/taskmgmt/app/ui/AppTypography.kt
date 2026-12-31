package gov.taskmgmt.app.ui

import androidx.compose.material3.Typography
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import gov.taskmgmt.app.R

private val ArabicFont = FontFamily(Font(R.font.noto_sans_arabic))
private val Defaults = Typography()

/** Bundled, unmodified Noto Sans Arabic; OFL license ships in assets/fonts/OFL.txt. */
val AppTypography = Typography(
    displayLarge = Defaults.displayLarge.copy(fontFamily = ArabicFont),
    displayMedium = Defaults.displayMedium.copy(fontFamily = ArabicFont),
    displaySmall = Defaults.displaySmall.copy(fontFamily = ArabicFont),
    headlineLarge = Defaults.headlineLarge.copy(fontFamily = ArabicFont),
    headlineMedium = Defaults.headlineMedium.copy(fontFamily = ArabicFont),
    headlineSmall = Defaults.headlineSmall.copy(fontFamily = ArabicFont),
    titleLarge = Defaults.titleLarge.copy(fontFamily = ArabicFont),
    titleMedium = Defaults.titleMedium.copy(fontFamily = ArabicFont),
    titleSmall = Defaults.titleSmall.copy(fontFamily = ArabicFont),
    bodyLarge = Defaults.bodyLarge.copy(fontFamily = ArabicFont),
    bodyMedium = Defaults.bodyMedium.copy(fontFamily = ArabicFont),
    bodySmall = Defaults.bodySmall.copy(fontFamily = ArabicFont),
    labelLarge = Defaults.labelLarge.copy(fontFamily = ArabicFont),
    labelMedium = Defaults.labelMedium.copy(fontFamily = ArabicFont),
    labelSmall = Defaults.labelSmall.copy(fontFamily = ArabicFont),
)
