// Kernel mode <-> gateway child environment. The agent reads DAEBOT_SHADOW and DAEBOT_KERNEL (src/config.ts; the pre-rename names are only a fallback there):
//   shadow  = DAEBOT_SHADOW truthy ("1")
//   kernel  = DAEBOT_KERNEL !== "0"
export const KERNEL_MODES = Object.freeze({
  enforced: { label: "Enforced", env: { DAEBOT_KERNEL: "1", DAEBOT_SHADOW: "0" } },
  shadow: { label: "Shadow (log only)", env: { DAEBOT_KERNEL: "1", DAEBOT_SHADOW: "1" } },
  off: { label: "Off", env: { DAEBOT_KERNEL: "0", DAEBOT_SHADOW: "0" } },
});

export function isKernelMode(m) {
  return typeof m === "string" && Object.prototype.hasOwnProperty.call(KERNEL_MODES, m);
}

export function envForKernelMode(mode) {
  if (!isKernelMode(mode)) throw new Error(`unknown kernel mode: ${String(mode)}`);
  return { ...KERNEL_MODES[mode].env };
}
