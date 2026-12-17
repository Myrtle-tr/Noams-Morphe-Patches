package app.noam.patches.blockblast.misc

import app.morphe.patcher.patch.rawResourcePatch
import app.noam.patches.blockblast.mod.Mod
import app.noam.patches.blockblast.mod.modLoaderPatch
import app.noam.patches.blockblast.shared.Constants.COMPATIBILITY_BLOCK_BLAST

@Suppress("unused")
val autoPlayAiPatch = rawResourcePatch(
    name = "Auto-play AI",
    description = "Adds the Auto-Play AI controls to the in-game Mod menu.",
    default = false,
) {
    compatibleWith(COMPATIBILITY_BLOCK_BLAST)
    dependsOn(modLoaderPatch)
    execute { Mod.enable("autoPlayAI", uses = listOf("traySolver")) }
}
