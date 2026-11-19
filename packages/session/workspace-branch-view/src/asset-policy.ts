/** Names omitted from workspace view copies. */
const directories = new Set(['.venv', 'venv', '__pycache__'])
const extensions = [
  '.pt', '.pth', '.safetensors', '.gguf', '.ckpt', '.trama', '.onnx', '.npy', '.npz', '.pkl', '.pickle', '.parquet',
]
export const MAX_ASSET_BYTES = 32 * 1024 * 1024

export function isExcludedAsset(name: string): boolean {
  const normalized = name.toLowerCase()
  return directories.has(normalized) || extensions.some(extension => normalized.endsWith(extension))
}
