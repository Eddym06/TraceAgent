/**
 * Cordis-free React primitives styled only through `--dsw-*` tokens.
 */

export { TaskChecklist, TaskProgress } from './TaskChecklist.tsx'
export type { TaskChecklistItem, TaskChecklistLabels, TaskChecklistProps, TaskProgressProps, TaskStatus } from './TaskChecklist.tsx'
export { StateDot } from './StateDot.tsx'
export type { StateDotState } from './StateDot.tsx'
export { ChangeCounts } from './ChangeCounts.tsx'
export type { ChangeCountsProps } from './ChangeCounts.tsx'
export { DisclosureRow } from './DisclosureRow.tsx'
export type { DisclosureRowProps } from './DisclosureRow.tsx'
export { Button } from './Button.tsx'
export type { ButtonVariant } from './Button.tsx'
export { Pill } from './Pill.tsx'
export { Tag } from './Tag.tsx'
export type { TagTone } from './Tag.tsx'
export { Switch } from './Switch.tsx'
export { Input } from './Input.tsx'
export { Menu } from './Menu.tsx'
export type { MenuEntry, MenuItem, MenuSeparator, MenuLabel } from './Menu.tsx'
export { useAnchoredMaxHeight } from './useAnchoredMaxHeight.ts'
export { useAnchoredPosition } from './useAnchoredPosition.ts'
export type { AnchoredPositionOptions } from './useAnchoredPosition.ts'
export { useDismissOnOutsidePointer } from './useDismissOnOutsidePointer.ts'
export { HoverCard } from './HoverCard.tsx'
export { Modal } from './Modal.tsx'
export { BottomSheet } from './BottomSheet.tsx'
export { useMobilePresentation } from './useMobilePresentation.ts'
export { formatClock } from './clock.ts'
export type { BottomSheetProps } from './BottomSheet.tsx'
export { OnboardingSurface } from './OnboardingSurface.tsx'
export { RiskConfirmation } from './RiskConfirmation.tsx'
export type { RiskConfirmationProps } from './RiskConfirmation.tsx'
export { ConnectionIndicator } from './ConnectionIndicator.tsx'
export type { ConnectionIndicatorState } from './ConnectionIndicator.tsx'
export {
  FishLogo, FISH_LOGO_NODES, FISH_LOGO_PATH, FISH_LOGO_TILE_PATH, FISH_LOGO_VIEWBOX,
} from './FishLogo.tsx'
export { TraceAgentMark } from './TraceAgentMark.tsx'
export type { TraceAgentMarkProps } from './TraceAgentMark.tsx'
export {
  TraceGlyph, resolveGlyphVariant, GLYPH_ASPECT,
  DEFAULT_GLYPH_PALETTE, DEFAULT_GLYPH_PALETTES, getGlyphPalette, glyphPaletteNames, registerGlyphPalette,
} from './brand/index.ts'
export type {
  TraceGlyphProps, GlyphVariant, GlyphMode, GlyphFrame, GlyphWindow,
  GlyphGradient, GlyphPalette, GlyphPaletteName, GlyphTone, GlyphToneMap,
} from './brand/index.ts'
export { BrandWordmark } from './BrandWordmark.tsx'
export type { BrandWordmarkProps } from './BrandWordmark.tsx'
export { ReferenceIcon } from './ReferenceIcon.tsx'
export type { ReferenceIconKind, ReferenceIconProps } from './ReferenceIcon.tsx'
export { LinkIcon, classifyLinkPath } from './LinkIcon.tsx'
export type { LinkIconKind, LinkIconProps } from './LinkIcon.tsx'
export { FileTypeIcon, classifyFileType, fileExtension } from './FileTypeIcon.tsx'
export type {
  CodeFileType, FileType, FileTypeIconProps, FileTypeKind, FileTypeProjectContext,
} from './FileTypeIcon.tsx'
export { projectUserText, type UserTextReferences } from './user-text.tsx'
export { markPasted, rememberPaste, splitPasted, type PastedSegment } from './pasted-text.ts'
export { Tooltip } from './Tooltip.tsx'
export type { TooltipSide } from './Tooltip.tsx'
export { Toast } from './Toast.tsx'
export { Portal } from './Portal.tsx'
export type { PortalProps } from './Portal.tsx'
export { fileSizeText } from './file-size.ts'
export { writeClipboard } from './clipboard.ts'
export { relativeTime } from './relative-time.ts'
export { rankByName } from './rank-by-name.ts'
export type { RelativeTime, RelativeTimeUnit } from './relative-time.ts'
export { JsonTree } from './JsonTree.tsx'
export type { JsonTreeProps, JsonTreeLabels } from './JsonTree.tsx'
export { TerminalBlock, DEFAULT_TERMINAL_MAX_LINES } from './TerminalBlock.tsx'
export type { TerminalBlockProps, TerminalBlockLabels } from './TerminalBlock.tsx'
export { ReadBlock, DEFAULT_READ_MAX_LINES } from './ReadBlock.tsx'
export type { ReadBlockProps, ReadBlockLine, ReadBlockLabels } from './ReadBlock.tsx'
export { DiffBlock, DEFAULT_DIFF_MAX_LINES, diffTotals } from './DiffBlock.tsx'
export type { DiffBlockProps, DiffHunk, DiffBlockLabels } from './DiffBlock.tsx'
export { SearchBlock, DEFAULT_SEARCH_MAX_LINES } from './SearchBlock.tsx'
export type {
  SearchBlockProps, SearchMatchesBlockProps, SearchPathsBlockProps, SearchFileGroup, SearchBlockLineMatch,
  SearchBlockLabels,
} from './SearchBlock.tsx'
export { WebBlock } from './WebBlock.tsx'
export type {
  WebBlockProps, WebSearchBlockProps, WebFetchBlockProps, WebSourceView, WebBlockLabels,
} from './WebBlock.tsx'
export { CodeBlock, isTerminalCommandLang } from './markdown/CodeBlock.tsx'
export type { CodeBlockProps, TerminalCommandRunner } from './markdown/CodeBlock.tsx'
export { JsonBlock } from './markdown/JsonBlock.tsx'
export { MarkdownText } from './markdown/MarkdownText.tsx'
export type { MarkdownCodeLabels, MarkdownFileMentions, MarkdownLabels, MarkdownPathImages, MarkdownPathRefs } from './markdown/MarkdownText.tsx'
export type { HtmlPreviewLabels } from './markdown/HtmlPreview.tsx'
export { extractMarkdownPlainText } from './markdown/plain-text.ts'
export type { MarkdownPlainTextMode, MarkdownPlainTextOptions } from './markdown/plain-text.ts'
export * from './icons/index.tsx'
export {
  ensureMaterialIconMap, FALLBACK_MATERIAL_MAP, getMaterialIconMap, MATERIAL_ICON_BASE, MaterialFileIcon,
  primeMaterialIconMap, resolveMaterialIcon, subscribeMaterialIconMap, useIsDarkTheme,
} from './MaterialFileIcon.tsx'
export type { MaterialFileIconProps, MaterialIconMap, MaterialIconQuery } from './MaterialFileIcon.tsx'
export { setPathRefsService, usePathKind, usePathRefsService } from './path-refs-service.ts'
export type { PathKind, PathRefsService } from './path-refs-service.ts'
export { baseName, findPaths, guessPathKind, isWholePath } from './path-refs.ts'
export type { PathMatch } from './path-refs.ts'
export { parseAnsiLines } from './ansi.ts'
export type { AnsiLine, AnsiSpan } from './ansi.ts'
