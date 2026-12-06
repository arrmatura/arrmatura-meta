/** A `.meta` name as a constant's name: `contract` → `CONTRACT`, `brainLayers` → `BRAIN_LAYERS`. */
export function constName(name: string) {
  return name.replace(/([a-z\d])([A-Z])/g, "$1_$2").toUpperCase();
}
