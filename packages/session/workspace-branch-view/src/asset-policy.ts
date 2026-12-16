/** Names omitted from workspace view copies. */
const directories = new Set(['.venv', 'venv', '__pycache__'])
const extensions = [
  '.pt', '.pth', '.safetensors', '.gguf', '.ckpt', '.trama', '.onnx', '.npy', '.npz', '.pkl', '.pickle', '.parquet',
]
/** Largest asset file, in bytes, that is copied or captured. */
export const MAX_ASSET_BYTES = 32 * 1024 * 1024

/**
 * Whether a file name is an asset kind that is left out.
 * @param name - file name to check.
 * @returns whether the file is left out.
 */
export function isExcludedAsset(name: string): boolean {
  const normalized = name.toLowerCase()
  return directories.has(normalized) || extensions.some(extension => normalized.endsWith(extension))
}
