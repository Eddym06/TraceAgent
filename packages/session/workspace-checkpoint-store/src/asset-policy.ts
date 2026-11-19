/** Versioned exclusion policy for new checkpoints. Existing manifests have no policy. */
export const ASSET_POLICY = 'standard-v2' as const
export type AssetPolicy = 'standard-v1' | typeof ASSET_POLICY

const directories = new Set(['.venv', 'venv', '__pycache__'])
const extensions = ['.pt', '.pth', '.safetensors', '.gguf', '.ckpt', '.trama', '.onnx']
const extraExtensions = ['.npy', '.npz', '.pkl', '.pickle', '.parquet']

/** Whether a single name is excluded at any depth by the standard policy. */
export function isExcludedAsset(name: string, policy: AssetPolicy): boolean {
  const normalized = name.toLowerCase()
  return directories.has(normalized) || extensions.some(extension => normalized.endsWith(extension))
    || (policy === ASSET_POLICY && extraExtensions.some(extension => normalized.endsWith(extension)))
}
