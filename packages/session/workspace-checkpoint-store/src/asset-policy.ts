/** Versioned exclusion policy for new checkpoints. Existing manifests have no policy. */
export const ASSET_POLICY = 'standard-v1' as const

const directories = new Set(['.venv', 'venv', '__pycache__'])
const extensions = ['.pt', '.pth', '.safetensors', '.gguf', '.ckpt', '.trama', '.onnx']

/** Whether a single name is excluded at any depth by the standard policy. */
export function isExcludedAsset(name: string): boolean {
  const normalized = name.toLowerCase()
  return directories.has(normalized) || extensions.some(extension => normalized.endsWith(extension))
}
