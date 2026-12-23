import type { EditorPreset } from "./preset";

export function unframedPreset(preset: EditorPreset): EditorPreset {
  return {
    ...preset,
    bg_mode: "Solid",
    bg_value: "transparent",
    bg_radius: 0,
    padding: preset.padding + preset.border_width,
    border_width: 0,
    radius: 0,
    shadow_enabled: false,
  };
}
