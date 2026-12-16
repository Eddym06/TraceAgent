/** Versioned exclusion policy for new checkpoints. Existing manifests have no policy. */
export const ASSET_POLICY = 'standard-v3' as const
/** Which asset policy a checkpoint was captured under. */
export type AssetPolicy = 'standard-v1' | 'standard-v2' | typeof ASSET_POLICY
/** Largest asset file, in bytes, that is copied or captured. */
export const MAX_ASSET_BYTES = 32 * 1024 * 1024

const directories = new Set(['.venv', 'venv', '__pycache__'])
const extensions = ['.pt', '.pth', '.safetensors', '.gguf', '.ckpt', '.trama', '.onnx']
const extraExtensions = ['.npy', '.npz', '.pkl', '.pickle', '.parquet']

/**
 * Whether a single name is excluded at any depth by the standard policy.
 * @param name - name to look up.
 * @param policy - policy that decides what is allowed.
 * @returns whether the name is excluded.
 */
export function isExcludedAsset(name: string, policy: AssetPolicy): boolean {
  const normalized = name.toLowerCase()
  return directories.has(normalized) || extensions.some(extension => normalized.endsWith(extension))
    || (policy !== 'standard-v1' && extraExtensions.some(extension => normalized.endsWith(extension)))
}

/**
 * Only the third policy excludes individual regular files by size.
 * @param size - file size in bytes.
 * @param policy - policy that decides what is allowed.
 * @returns whether the file is too large to capture.
 */
export function isOversizedAsset(size: number, policy: AssetPolicy | undefined): boolean {
  return policy === 'standard-v3' && size > MAX_ASSET_BYTES
}
